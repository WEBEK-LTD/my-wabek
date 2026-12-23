// Conversation analysis (roadmap #86 #87) — server only. ONE model call per
// analysis gives both parts the account has switched on:
//   * sentiment + buying intent → ai_conversation_insights (inbox badges and
//     filters, lead score rule `ai_buying_intent`, priority routing)
//   * values found in the chat → ai_field_suggestions (a person accepts them),
//     or written to the contact directly above the confidence threshold
// Each part consumes its own monthly quota; a part out of quota is left out.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { recordVisible, type RecordAccess } from '@/lib/governance/scope'
import { BUILTIN_FIELDS, decideFieldUpdate, normalizeExtracted, parseInsight, routedPriority, type Insight } from './core'
import { fenceConversation, type Turn } from './safety'
import { aiComplete, aiConfigured } from './provider'
import { addTokens, check, consumeQuota, featureOn, loadSettings, planAccess, recentMessages, releaseQuota, type DB } from './server'

interface FieldDef { key: string; label: string; type: string; options: string[] }

export interface AnalysisResult { insight: Insight | null; suggested: number; applied: number; skipped?: string }

export async function analyzeContact(ownerId: string, contactId: string, opts: { force?: boolean } = {}): Promise<AnalysisResult> {
  const db = supabaseAdmin()
  const [access, settings] = await Promise.all([planAccess(ownerId), loadSettings(db, ownerId)])
  let doSentiment = featureOn(access, settings, 'sentiment')
  let doExtract = featureOn(access, settings, 'extraction')
  if (!doSentiment && !doExtract) return { insight: null, suggested: 0, applied: 0, skipped: 'off' }
  if (!(await aiConfigured())) return { insight: null, suggested: 0, applied: 0, skipped: 'ai_not_configured' }

  const { data: contact } = await db.from('contacts').select('id, name, email, variables').eq('id', contactId).eq('user_id', ownerId).maybeSingle()
  if (!contact) return { insight: null, suggested: 0, applied: 0, skipped: 'not_found' }
  const msgs = await recentMessages(db, ownerId, contactId, { limit: 30 })
  const inbound = msgs.filter(m => m.direction === 'inbound')
  if (!inbound.length) return { insight: null, suggested: 0, applied: 0, skipped: 'no_messages' }

  // Skip when nothing new since the last analysis (cost guard), unless forced.
  const lastAt = msgs[msgs.length - 1].created_at
  if (!opts.force) {
    const { data: prev } = await db.from('ai_conversation_insights').select('last_message_at').eq('user_id', ownerId).eq('contact_id', contactId).maybeSingle()
    if (prev && (prev as { last_message_at: string | null }).last_message_at === lastAt) return { insight: null, suggested: 0, applied: 0, skipped: 'unchanged' }
  }

  const fields = doExtract ? await targetFields(db, ownerId, settings.extract_fields) : []
  if (!fields.length) doExtract = false
  if (doSentiment && !(await consumeQuota(ownerId, 'sentiment', access.limits.sentiment))) doSentiment = false
  if (doExtract && !(await consumeQuota(ownerId, 'extraction', access.limits.extraction))) doExtract = false
  if (!doSentiment && !doExtract) return { insight: null, suggested: 0, applied: 0, skipped: 'quota' }
  const giveBack = async () => {
    if (doSentiment) await releaseQuota(ownerId, 'sentiment')
    if (doExtract) await releaseQuota(ownerId, 'extraction')
  }

  const turns: Turn[] = await withTranscripts(db, msgs)
  const parts = [
    doSentiment ? '"sentiment": "positive|neutral|negative|angry" (the customer\'s mood now), "sentiment_score": -1..1, "intent": "none|low|medium|high" (how likely they are to buy / book soon), "intent_score": 0..100, "reasons": ["short reason", …],' : '',
    '"language": "<ISO 639-1 of the customer>",',
    doExtract ? `"fields": [{"key": "<one of the keys below>", "value": "<value exactly as stated by the customer>", "confidence": 0..1, "evidence": "<short quote>"}] — only values the CUSTOMER stated about THEMSELVES; never guess. Keys:\n${fields.map(f => `  - ${f.key}: ${f.label} (${f.type}${f.options.length ? `: ${f.options.join(' | ')}` : ''})`).join('\n')}` : '"fields": []',
  ].filter(Boolean).join('\n')
  const out = await aiComplete({
    system: `You analyse a WhatsApp conversation between a business and one customer for the business's CRM.\nReturn JSON with:\n${parts}`,
    user: fenceConversation(turns, { maxChars: 7000, perTurn: 900 }),
    json: true, maxTokens: 500, temperature: 0,
  }).catch(async e => { await giveBack(); throw e })
  await addTokens(ownerId, doSentiment ? 'sentiment' : 'extraction', out)
  const insight = parseInsight(out.text)
  if (!insight) { await giveBack(); return { insight: null, suggested: 0, applied: 0, skipped: 'unparseable' } }

  if (doSentiment) {
    await db.from('ai_conversation_insights').upsert({
      user_id: ownerId, contact_id: contactId, sentiment: insight.sentiment, sentiment_score: insight.sentimentScore,
      intent: insight.intent, intent_score: insight.intentScore, reasons: insight.reasons, language: insight.language,
      messages_analyzed: msgs.length, last_message_at: lastAt, analyzed_at: new Date().toISOString(),
    }, { onConflict: 'user_id,contact_id' })
    if (settings.sentiment_routing) await routeConversations(db, ownerId, contactId, insight)
    await rescore(db, ownerId, contactId)
  } else {
    // Keep the "unchanged" guard working for extraction-only accounts.
    await db.from('ai_conversation_insights').upsert({ user_id: ownerId, contact_id: contactId, language: insight.language, messages_analyzed: msgs.length, last_message_at: lastAt, analyzed_at: new Date().toISOString() }, { onConflict: 'user_id,contact_id' })
  }

  let suggested = 0, applied = 0
  if (doExtract) {
    const r = await storeFieldValues(db, ownerId, contact as { id: string; name: string | null; email: string | null; variables: Record<string, string> | null }, fields, insight, settings)
    suggested = r.suggested; applied = r.applied
  }
  return { insight: doSentiment ? insight : null, suggested, applied }
}

async function targetFields(db: DB, ownerId: string, only: string[]): Promise<FieldDef[]> {
  const { data, error } = await db.from('crm_field_definitions').select('key, label, type, options').eq('user_id', ownerId).order('position')
  if (error && !isMissingDbObject(error)) throw error
  const custom = ((data || []) as FieldDef[]).filter(f => f.type !== 'file').map(f => ({ ...f, options: Array.isArray(f.options) ? f.options.map(String) : [] }))
  const all: FieldDef[] = [
    { key: 'email', label: BUILTIN_FIELDS.email.label, type: 'email', options: [] },
    { key: 'name', label: BUILTIN_FIELDS.name.label, type: 'text', options: [] },
    ...custom,
  ]
  return (only.length ? all.filter(f => only.includes(f.key)) : all).slice(0, 30)
}

async function withTranscripts(db: DB, msgs: Awaited<ReturnType<typeof recentMessages>>): Promise<Turn[]> {
  const audio = msgs.filter(m => m.type === 'audio' || m.type === 'ptt').map(m => m.id)
  const tr = new Map<string, string>()
  if (audio.length) {
    const { data } = await db.from('ai_message_annotations').select('message_id, transcript').in('message_id', audio)
    for (const a of (data || []) as { message_id: string; transcript: string | null }[]) if (a.transcript) tr.set(a.message_id, a.transcript)
  }
  return msgs.map(m => ({
    from: (m.direction === 'inbound' ? 'customer' : m.meta?.source === 'ai_assistant' ? 'ai' : 'business') as Turn['from'],
    text: tr.has(m.id) ? `[voice note] ${tr.get(m.id)}` : String(m.content || ''),
    at: m.created_at,
  })).filter(t => t.text && !/^\[(image|video|audio|document|sticker|ptt|location|contacts)\]$/i.test(t.text.trim()))
}

async function routeConversations(db: DB, ownerId: string, contactId: string, insight: Insight) {
  const { data } = await db.from('conversation_assignments').select('id, priority, status').eq('owner_id', ownerId).eq('contact_id', contactId)
  for (const conv of (data || []) as { id: string; priority: string | null; status: string }[]) {
    if (conv.status === 'resolved' || conv.status === 'spam') continue
    const p = routedPriority(conv.priority, insight)
    if (p) await db.from('conversation_assignments').update({ priority: p, updated_at: new Date().toISOString() }).eq('id', conv.id)
  }
}

async function rescore(db: DB, ownerId: string, contactId: string) {
  try {
    const { rescoreContact } = await import('@/lib/crm/score')
    const { data: c } = await db.from('contacts').select('id, phone, email, lifecycle_stage, opted_out, is_blocked').eq('id', contactId).eq('user_id', ownerId).maybeSingle()
    if (c) await rescoreContact(db, ownerId, c as never)
  } catch (e) {
    if (!isMissingDbObject(e)) console.error('[ai-crm] rescore failed:', (e as Error)?.message)
  }
}

async function storeFieldValues(
  db: DB, ownerId: string, contact: { id: string; name: string | null; email: string | null; variables: Record<string, string> | null },
  fields: FieldDef[], insight: Insight, settings: Awaited<ReturnType<typeof loadSettings>>,
): Promise<{ suggested: number; applied: number }> {
  let suggested = 0, applied = 0
  // The model took a while: what the team entered meanwhile stays.
  const fresh = check(await db.from('contacts').select('id, name, email, variables').eq('id', contact.id).eq('user_id', ownerId).maybeSingle())
  if (!fresh) return { suggested, applied }
  contact = fresh as typeof contact
  const vars = { ...(contact.variables || {}) }
  const contactPatch: Record<string, unknown> = {}
  const auto: Record<string, unknown>[] = []
  for (const f of insight.fields) {
    const def = fields.find(d => d.key === f.key)
    if (!def) continue
    const value = normalizeExtracted(f.key, f.value, def.type === 'email' || f.key === 'name' ? null : { type: def.type as never, options: def.options })
    if (!value) continue
    const current = f.key === 'email' ? contact.email : f.key === 'name' ? contact.name : vars[f.key]
    const decision = decideFieldUpdate({ mode: settings.extract_mode, threshold: settings.extract_threshold, confidence: f.confidence, current, value })
    if (decision === 'skip') continue
    const row = {
      user_id: ownerId, contact_id: contact.id, field_key: f.key, field_label: def.label, value, previous_value: current || null,
      confidence: Math.round(f.confidence * 100) / 100, evidence: f.evidence || null, source: 'analysis' as const,
    }
    if (await wasDismissed(db, row)) continue
    if (decision === 'auto') {
      if (f.key === 'email') contactPatch.email = value
      else if (f.key === 'name') contactPatch.name = value
      else vars[f.key] = value
      auto.push({ ...row, status: 'auto_applied', decided_at: new Date().toISOString() })
      applied++
    } else if (await suggestValue(db, row)) suggested++
  }
  if (applied) {
    const patch = { ...contactPatch, ...(Object.keys(vars).length ? { variables: vars } : {}) }
    check(await db.from('contacts').update(patch).eq('id', contact.id).eq('user_id', ownerId))
    await db.from('ai_field_suggestions').insert(auto)
  }
  return { suggested, applied }
}

export interface FieldValueFound {
  user_id: string; contact_id: string; field_key: string; field_label: string | null; value: string; previous_value: string | null
  confidence: number; evidence: string | null; source: 'analysis' | 'agent'
}

/** The team already said no to this value for this field of the customer. */
async function wasDismissed(db: DB, r: Pick<FieldValueFound, 'user_id' | 'contact_id' | 'field_key' | 'value'>): Promise<boolean> {
  const rows = check(await db.from('ai_field_suggestions').select('value').eq('user_id', r.user_id).eq('contact_id', r.contact_id).eq('field_key', r.field_key).eq('status', 'rejected').limit(200)) as { value: string }[]
  return rows.some(x => x.value.trim().toLowerCase() === r.value.trim().toLowerCase())
}

/** Asks the team to accept a value: one open suggestion per field, the newest. False when it was dismissed before or already waits. */
export async function suggestValue(db: DB, r: FieldValueFound): Promise<boolean> {
  if (await wasDismissed(db, r)) return false
  const open = check(await db.from('ai_field_suggestions').select('id, value').eq('contact_id', r.contact_id).eq('field_key', r.field_key).eq('status', 'pending')) as { id: string; value: string }[]
  if (open.some(x => x.value === r.value)) return false
  if (open.length) check(await db.from('ai_field_suggestions').update({ status: 'superseded' }).in('id', open.map(x => x.id)))
  check(await db.from('ai_field_suggestions').insert({ ...r, status: 'pending', decided_at: null }))
  return true
}

/** Accept (optionally edited) or reject a suggestion. */
export async function decideSuggestion(db: DB, ownerId: string, actorId: string, id: string, accept: boolean, editedValue: string | undefined, access: RecordAccess): Promise<{ ok: boolean; code?: string }> {
  const { data: s } = await db.from('ai_field_suggestions').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()
  const row = s as { id: string; contact_id: string; field_key: string; value: string; status: string } | null
  if (!row || !(await recordVisible(access, 'contact', row.contact_id))) return { ok: false, code: 'not_found' }
  if (row.status !== 'pending') return { ok: false, code: 'already_decided' }
  if (accept) {
    let value = typeof editedValue === 'string' && editedValue.trim() ? editedValue.trim().slice(0, 500) : row.value
    const { data: c } = await db.from('contacts').select('variables').eq('id', row.contact_id).eq('user_id', ownerId).maybeSingle()
    if (!c) return { ok: false, code: 'not_found' }
    let set: Record<string, unknown>
    if (row.field_key === 'email') {
      const v = normalizeExtracted('email', value)
      if (!v) return { ok: false, code: 'invalid_value' }
      set = { email: v }
    } else if (row.field_key === 'name') {
      set = { name: value.slice(0, 120) }
    } else {
      const { data: def } = await db.from('crm_field_definitions').select('type, options').eq('user_id', ownerId).eq('key', row.field_key).maybeSingle()
      if (def) {
        const v = normalizeExtracted(row.field_key, value, { type: (def as { type: string }).type as never, options: ((def as { options: unknown }).options as string[]) || [] })
        if (!v) return { ok: false, code: 'invalid_value' }
        value = v
      }
      const vars = { ...(((c as { variables?: Record<string, string> | null }).variables) || {}), [row.field_key]: value }
      set = { variables: vars }
    }
    check(await db.from('contacts').update(set).eq('id', row.contact_id).eq('user_id', ownerId))
    check(await db.from('ai_field_suggestions').update({ status: 'accepted', value, decided_by: actorId, decided_at: new Date().toISOString() }).eq('id', id))
  } else {
    check(await db.from('ai_field_suggestions').update({ status: 'rejected', decided_by: actorId, decided_at: new Date().toISOString() }).eq('id', id))
  }
  return { ok: true }
}
