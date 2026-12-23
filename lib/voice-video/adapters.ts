// Adapters to Wave-B areas that were built in parallel, wired at integration.
// Each keeps its fallback when the real module is off for the plan or fails.
//
//   summarizeCall      → own AI prompt, else first caller lines. lib/ai-crm/summary.ts only
//                        summarises a contact's stored messages (no transcript input), so it is not used.
//   pickCallbackOwner  → lib/crm-automation/assignment.ts chooseMember (lead assignment, availability,
//                        shifts, may edit the CRM)                              fallback: the number's callback assignee
//   recordConsentEvent → lib/governance/consent.ts recordConsent (consent log)  fallback: no-op (the call row keeps the disclosure text)
import { getAIClient } from '@/lib/ai-engine'
import { fallbackSummary, type TranscriptEntry } from './voice/rules'
import type { Lang } from './texts'

const LANG_NAME: Record<Lang, string> = { en: 'English', ar: 'Arabic', fr: 'French', tr: 'Turkish' }

export async function summarizeCall(p: { ownerId: string; transcript: TranscriptEntry[]; lang: Lang }): Promise<string> {
  const lines = p.transcript.filter(e => e.role !== 'system').map(e => `${e.role === 'bot' ? 'Assistant' : 'Caller'}: ${e.text}`).join('\n')
  if (!lines.trim()) return ''
  try {
    const { client, model } = await getAIClient({ timeoutMs: 12000, maxRetries: 1 })
    const r = await client.chat.completions.create({
      model, temperature: 0.2, max_tokens: 220,
      messages: [
        { role: 'system', content: `Summarise this phone call between a business's AI assistant and a caller for the business's team, in ${LANG_NAME[p.lang]}. Two to four short sentences: who called, what they wanted, what was done or promised, anything the team must do. Plain text.` },
        { role: 'user', content: lines.slice(-12000) },
      ],
    })
    const out = String(r.choices?.[0]?.message?.content || '').trim()
    if (out) return out.slice(0, 1500)
  } catch (e) {
    console.warn('[voice] summary AI failed:', (e as Error)?.message)
  }
  return fallbackSummary(p.transcript)
}

/**
 * Callback task owner. When the account uses lead assignment (plan
 * allow_lead_assignment + settings on), the number's callback assignee is kept
 * if they can take work now (availability / shifts); otherwise the account's
 * default strategy picks someone who may edit the CRM. Anything else → the
 * number's assignee, unless that person left the team.
 */
export async function pickCallbackOwner(p: { ownerId: string; numberAssignee: string | null }): Promise<string | null> {
  try {
    const [{ supabaseAdmin }, { automationPlanFor, loadSettingsSafe }, { chooseMember, leadPool, loadTeamState }] = await Promise.all([
      import('@/lib/supabase'), import('@/lib/crm-automation/server'), import('@/lib/crm-automation/assignment'),
    ])
    const db = supabaseAdmin()
    const [plan, team] = await Promise.all([automationPlanFor(p.ownerId), loadTeamState(db, p.ownerId, { section: 'crm' })])
    const numberAssignee = p.numberAssignee && team.active.has(p.numberAssignee) ? p.numberAssignee : null
    if (!plan.allow_lead_assignment) return numberAssignee
    const settings = await loadSettingsSafe(db, p.ownerId)
    if (!settings.assign_enabled || !settings.assign_conversations) return numberAssignee
    const rules = { respectAvailability: settings.respect_availability, useShifts: plan.allow_shifts && settings.respect_shifts }
    if (numberAssignee) {
      const own = await chooseMember(db, p.ownerId, { ...team, people: [numberAssignee] }, { pool: [], strategy: 'round_robin', cursor: null, ...rules })
      if (own) return own
    }
    const member = await chooseMember(db, p.ownerId, team, { pool: leadPool(settings, team), strategy: settings.assign_strategy, cursor: settings.rr_cursor, ...rules })
    if (!member) return numberAssignee
    await db.from('crm_automation_settings').update({ rr_cursor: member }).eq('user_id', p.ownerId)
    return member
  } catch (e) {
    console.warn('[voice] callback assignment failed:', (e as Error)?.message)
    return p.numberAssignee
  }
}

/**
 * The AI-call disclosure / recording notice the caller heard, as consent-log
 * evidence (governance; stored only while the plan includes the privacy
 * center). Calls without a contact (hidden caller ID) keep the text on the
 * call row only.
 */
export async function recordConsentEvent(p: { ownerId: string; contactId: string | null; kind: 'ai_call_disclosure' | 'call_recording'; text: string; callId: string }): Promise<void> {
  if (!p.contactId) return
  try {
    const { recordConsent } = await import('@/lib/governance/consent')
    await recordConsent({
      ownerId: p.ownerId, contactId: p.contactId, status: 'granted', channel: 'phone_call', purpose: 'service',
      source: p.kind === 'call_recording' ? 'Phone call: recording notice' : 'Phone call: AI assistant disclosure',
      textShown: p.text, evidence: { call_id: p.callId, kind: p.kind },
    })
  } catch (e) {
    console.warn('[voice] governance consent failed:', (e as Error)?.message)
  }
}
