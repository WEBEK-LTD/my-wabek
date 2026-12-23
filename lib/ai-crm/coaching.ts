// Agent reply quality scoring (roadmap #94) — server only, Business, opt-in.
// Scores HUMAN replies sent from the inbox: speed (pure: time since the
// customer's unanswered message), tone, accuracy against the knowledge base
// and a missed upsell, with one coaching tip. Internal only — never shown or
// sent to customers; managers see everyone, members only their own scores.
import { supabaseAdmin } from '@/lib/supabase'
import { kbForMessage } from '@/lib/crm-support/kb'
import { LANG_NAMES, normLang, overallScore, parseCoaching, speedScore } from './core'
import { cleanCustomerText, fenceText, redactSensitive } from './safety'
import { check, meteredComplete, planAccess, type DB } from './server'

export async function scoreReply(ownerId: string, messageId: string): Promise<'done' | 'skip'> {
  const db = supabaseAdmin()
  const { data: m } = await db.from('messages').select('id, contact_id, instance_id, content, type, meta, created_at, direction')
    .eq('id', messageId).eq('user_id', ownerId).maybeSingle()
  const reply = m as { id: string; contact_id: string | null; instance_id: string | null; content: string | null; type: string; meta: Record<string, unknown> | null; created_at: string; direction: string } | null
  const agentId = String(reply?.meta?.sent_by || '')
  if (!reply || reply.direction !== 'outbound' || reply.meta?.source !== 'live_chat' || !agentId || !reply.contact_id || !String(reply.content || '').trim()) return 'skip'
  const { data: exists } = await db.from('ai_reply_scores').select('id').eq('message_id', reply.id).maybeSingle()
  if (exists) return 'skip'

  // The customer's messages this reply answers: inbound since the previous outbound.
  const { data: before } = await db.from('messages').select('direction, content, created_at').eq('user_id', ownerId).eq('contact_id', reply.contact_id)
    .lt('created_at', reply.created_at).order('created_at', { ascending: false }).limit(12)
  const prior = (before || []) as { direction: string; content: string | null; created_at: string }[]
  const waiting: typeof prior = []
  for (const x of prior) { if (x.direction !== 'inbound') break; waiting.push(x) }
  if (!waiting.length) return 'skip' // follow-up message, not an answer
  const firstWaiting = waiting[waiting.length - 1]
  const seconds = Math.max(0, Math.round((Date.parse(reply.created_at) - Date.parse(firstWaiting.created_at)) / 1000))
  const question = waiting.reverse().map(x => String(x.content || '')).join('\n').trim()

  const [access, { data: owner }] = await Promise.all([planAccess(ownerId), db.from('users').select('language').eq('id', ownerId).maybeSingle()])
  const kb = await kbForMessage(ownerId, question).catch(() => null)
  const out = await meteredComplete(ownerId, 'coaching', access, {
    system: `You coach a customer-support agent of a business on WhatsApp. Score ONE reply.
- tone_score 0-100: polite, warm, clear, fitting the customer's mood and language
- accuracy_score 0-100: correct and complete versus the KNOWLEDGE BASE (when it covers the question; otherwise judge plausibility and completeness)
- upsell_missed: true only when there was a clear, natural opportunity to offer a relevant product, upgrade or booking and the agent missed it
- coaching: ONE short, kind, concrete tip for the agent, written in ${LANG_NAMES[normLang(owner?.language) || 'en'] || 'English'}
- flags: up to 3 of: no_greeting, too_short, too_long, wrong_info, no_question_answered, rude, missed_upsell, great_reply
JSON: {"tone_score": n, "accuracy_score": n, "upsell_missed": bool, "coaching": "", "flags": []}
${kb?.context ? `\n${kb.context}` : ''}`,
    user: `CUSTOMER:\n${fenceText(question, 1500)}\n\nAGENT REPLY:\n${fenceText(reply.content, 1500)}`,
    json: true, maxTokens: 300, temperature: 0,
  })
  const c = parseCoaching(out.text)
  if (!c) return 'skip'
  const speed = speedScore(seconds)
  await db.from('ai_reply_scores').upsert({
    user_id: ownerId, agent_id: agentId, message_id: reply.id, contact_id: reply.contact_id,
    inbound_excerpt: cleanCustomerText(redactSensitive(question), 300), reply_excerpt: cleanCustomerText(redactSensitive(String(reply.content)), 300),
    response_seconds: seconds, speed_score: speed, tone_score: c.tone, accuracy_score: c.accuracy, upsell_missed: c.upsellMissed,
    overall: overallScore(speed, c.tone, c.accuracy, c.upsellMissed), coaching: c.coaching || null, flags: c.flags,
  }, { onConflict: 'message_id' })
  return 'done'
}

/** Human inbox replies of the last `hours` not scored yet (for the cron). */
export async function unscoredReplies(db: DB, ownerId: string, hours: number, limit: number): Promise<string[]> {
  const since = new Date(Date.now() - hours * 3600_000).toISOString()
  const { data } = await db.from('messages').select('id').eq('user_id', ownerId).eq('direction', 'outbound')
    .eq('meta->>source', 'live_chat').gte('created_at', since).order('created_at', { ascending: false }).limit(200)
  const ids = ((data || []) as { id: string }[]).map(r => r.id)
  if (!ids.length) return []
  // A reply gets one job, also when there was nothing to score in it.
  const [scores, jobs] = await Promise.all([
    db.from('ai_reply_scores').select('message_id').in('message_id', ids),
    db.from('ai_jobs').select('dedupe_key').eq('user_id', ownerId).eq('kind', 'score_reply').in('dedupe_key', ids.map(id => `score:${id}`)),
  ])
  const known = new Set([
    ...(check(scores) as { message_id: string }[]).map(r => r.message_id),
    ...(check(jobs) as { dedupe_key: string }[]).map(r => r.dedupe_key.slice('score:'.length)),
  ])
  return ids.filter(id => !known.has(id)).slice(0, limit)
}
