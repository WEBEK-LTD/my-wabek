// Conversation summary + suggested next step (roadmap #85) — server only.
// Starter: on demand from the contact profile / inbox. Pro+: also automatic
// when a conversation is resolved (ai_jobs 'summary', queued by the cron).
import { supabaseAdmin } from '@/lib/supabase'
import type { MessageFilter } from '@/lib/governance/scope'
import { langName, parseSummary } from './core'
import { fenceConversation, type Turn } from './safety'
import { AiError, meteredComplete, planAccess, recentMessages, releaseQuota, type Access } from './server'

export interface SummaryRow {
  id: string; contact_id: string; instance_id: string | null; summary: string; next_step: string | null; key_points: string[]
  trigger: 'manual' | 'auto' | 'api'; message_count: number; last_message_at: string | null; language: string | null; created_at: string; created_by: string | null
}

export async function summarizeContact(p: {
  ownerId: string; contactId: string; instanceId?: string | null; trigger: SummaryRow['trigger']; actorId?: string | null
  /** Language to write the summary in (the reader's UI language). */
  uiLang?: string | null; access?: Access
  /** Leaves out the conversations the person asking may not read. */
  threads?: MessageFilter | null
}): Promise<SummaryRow> {
  const db = supabaseAdmin()
  const access = p.access || await planAccess(p.ownerId)
  const msgs = await recentMessages(db, p.ownerId, p.contactId, { limit: 60, instanceId: p.instanceId || null, threads: p.threads })
  if (!msgs.some(m => m.direction === 'inbound')) throw new AiError('no_messages', 422, 'No customer message to summarise')

  const audio = msgs.filter(m => m.type === 'audio' || m.type === 'ptt').map(m => m.id)
  const tr = new Map<string, string>()
  if (audio.length) {
    const { data } = await db.from('ai_message_annotations').select('message_id, transcript').in('message_id', audio)
    for (const a of (data || []) as { message_id: string; transcript: string | null }[]) if (a.transcript) tr.set(a.message_id, a.transcript)
  }
  const turns: Turn[] = msgs.map(m => ({
    from: (m.direction === 'inbound' ? 'customer' : m.meta?.source === 'ai_assistant' ? 'ai' : 'business') as Turn['from'],
    text: tr.has(m.id) ? `[voice note] ${tr.get(m.id)}` : String(m.content || ''),
  }))
  const lang = p.uiLang ? langName(p.uiLang) : 'English'
  const out = await meteredComplete(p.ownerId, 'summary', access, {
    system: `You summarise a WhatsApp conversation between a business and a customer for the business's team.
Write in ${lang}. Be factual and short; never invent facts.
JSON: {"summary": "<3-5 sentences: who the customer is, what they want, what was agreed, open questions>", "next_step": "<one concrete next action for the business>", "key_points": ["budget, dates, products, promises …"], "language": "<ISO 639-1 of the customer>"}`,
    user: fenceConversation(turns, { maxChars: 9000, perTurn: 900 }),
    json: true, maxTokens: 600, temperature: 0.2,
  })
  const s = parseSummary(out.text)
  if (!s) { await releaseQuota(p.ownerId, 'summary'); throw new AiError('ai_bad_output', 502, 'The AI returned an unusable summary') }
  const { data, error } = await db.from('ai_summaries').insert({
    user_id: p.ownerId, contact_id: p.contactId, instance_id: p.instanceId || null, summary: s.summary, next_step: s.nextStep || null,
    key_points: s.keyPoints, trigger: p.trigger, message_count: msgs.length, last_message_at: msgs[msgs.length - 1].created_at,
    language: s.language, model: out.model, created_by: p.actorId || null,
  }).select('*').single()
  if (error) throw error
  return data as SummaryRow
}
