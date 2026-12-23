// The call lifecycle, shared by every transport (Twilio webhooks, Vonage
// webhooks, the real-time voice-service). Transports only turn the results
// into TwiML / NCCO / JSON.
import { randomBytes } from 'crypto'
import { isAccountSuspended } from '@/lib/account-state'
import { appBaseUrl } from '@/lib/email'
import { messageLang } from '@/lib/appointments/messaging'
import { check, loadSettings, planAccess, minutesLeft, getCredential, findOrCreateContact, type DB } from '../server'
import { ctext, asLang } from '../texts'
import { appendTranscript, isOpen, openingDecision, openingLine, disclosureLine, wantsHuman, mustWrapUp, elapsedSeconds, MAX_EMPTY_TURNS, type Opening } from './rules'
import { spokenLang, isCallLanguage, type CallLanguage } from './languages'
import { aiTurn } from './brain'
import { pickCallbackOwner, recordConsentEvent } from '../adapters'
import { betterOutcome, type CallRow, type NumberRow, type CallOutcome } from './types'
import type { SpeakOpts } from './tts'
import type { Effects } from './tools'

export const NUMBER_COLS = '*'
export const newWebhookToken = () => randomBytes(24).toString('base64url')
export const callPageUrl = (id: string) => `${appBaseUrl()}/dashboard/voice-bot/calls/${id}`

export async function numberByToken(db: DB, token: string): Promise<NumberRow | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null
  const { data } = await db.from('voice_numbers').select(NUMBER_COLS).eq('webhook_token', token).maybeSingle()
  return (data as NumberRow) || null
}

export async function callByProviderId(db: DB, provider: 'twilio' | 'vonage', id: string): Promise<CallRow | null> {
  if (!id) return null
  const { data } = await db.from('voice_calls').select('*').eq('provider', provider).eq('provider_call_id', id).maybeSingle()
  return (data as CallRow) || null
}

export const callLang = (n: NumberRow): CallLanguage => (isCallLanguage(n.language) ? n.language : 'en-US')

export async function speakOpts(db: DB, n: NumberRow): Promise<SpeakOpts> {
  let el: SpeakOpts['elevenlabs'] = null
  if (n.tts_provider === 'elevenlabs' && n.elevenlabs_voice_id) {
    const c = await getCredential(db, n.user_id, 'elevenlabs')
    if (c?.api_key) el = { apiKey: c.api_key, voiceId: n.elevenlabs_voice_id }
  }
  return { ownerId: n.user_id, lang: callLang(n), voice: n.voice, elevenlabs: el }
}

async function save(db: DB, id: string, patch: Partial<CallRow>) {
  await db.from('voice_calls').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
}

export interface Begin { call: CallRow; opening: Opening; line: string; existing: boolean }

/** A new inbound call: decides the opening (bot / voicemail / forward / unavailable) and stores the call. */
export async function beginCall(db: DB, n: NumberRow, p: { provider: 'twilio' | 'vonage'; providerCallId: string; from: string; to: string }): Promise<Begin> {
  const lang = spokenLang(callLang(n))
  // The provider reached us: the number is wired to WABEK (Vonage URLs are pasted by hand).
  if (!n.webhook_configured_at) void db.from('voice_numbers').update({ webhook_configured_at: new Date().toISOString() }).eq('id', n.id).then(() => undefined, () => undefined)
  const existing = await callByProviderId(db, p.provider, p.providerCallId)
  const [settings, access, suspended] = await Promise.all([loadSettings(db, n.user_id), planAccess(n.user_id), isAccountSuspended(n.user_id)])
  const left = existing ? Number(existing.state?.minutes_left_at_start ?? Infinity) : await minutesLeft(db, n.user_id, access, settings)
  const opening = openingDecision({
    enabled: settings.voice_enabled && !suspended, numberActive: n.is_active, planAllows: access.voice, minutesLeft: left,
    open: isOpen(n.business_hours, n.timezone), afterHours: n.after_hours_action, forwardNumber: n.forward_number,
  })
  const business = (n.business_name || '').trim() || n.label || ''
  const line = opening.kind === 'unavailable' ? ctext(lang, 'unavailable')
    : opening.kind === 'voicemail' ? `${disclosureLine(lang, { business, disclosure: n.disclosure_text, recording: true })} ${ctext(lang, 'after_hours_voicemail')}`
    : opening.kind === 'forward' ? ctext(lang, 'connecting')
    : openingLine(lang, { business, disclosure: n.disclosure_text, greeting: n.greeting, recording: n.record_calls })
  if (existing) return { call: existing, opening, line, existing: true }

  const contactId = await findOrCreateContact(db, n.user_id, p.from, null, null, { source: 'other', source_detail: { channel: 'phone_call' } }).catch(() => null)
  const outcome: CallOutcome | null = opening.kind === 'unavailable' ? opening.outcome : opening.kind === 'forward' ? 'forwarded' : null
  let transcript = appendTranscript([], 'bot', line)
  if (opening.kind === 'unavailable') transcript = appendTranscript(transcript, 'system', opening.outcome)
  const row = {
    user_id: n.user_id, number_id: n.id, provider: p.provider, provider_call_id: p.providerCallId, direction: 'inbound',
    from_number: p.from || null, to_number: p.to || n.phone_number, contact_id: contactId, status: 'in_progress', outcome,
    language: n.language, mode: n.mode, transcript, forwarded_to: opening.kind === 'forward' ? opening.to : null,
    state: { minutes_left_at_start: Number.isFinite(left) ? left : null, disclosure: line, agreed: [] },
  }
  const ins = await db.from('voice_calls').upsert(row, { onConflict: 'provider,provider_call_id', ignoreDuplicates: true }).select('*').maybeSingle()
  const call = (ins.data as CallRow) || (await callByProviderId(db, p.provider, p.providerCallId))
  if (!call) check(ins as { data: unknown; error: unknown })
  if (opening.kind === 'bot' || opening.kind === 'voicemail') {
    void recordConsentEvent({ ownerId: n.user_id, contactId, kind: 'ai_call_disclosure', text: line, callId: call!.id })
  }
  return { call: call as CallRow, opening, line, existing: false }
}

export type HandoffPlan = { kind: 'forward'; to: string; say: string } | { kind: 'callback'; say: string; taskId: string | null }
export type TurnResult =
  | { next: 'listen'; say: string }
  | { next: 'end'; say: string }
  | { next: 'handoff'; plan: HandoffPlan; say: string }

/** Forward to the team during business hours, otherwise a callback task. */
export async function planHandoff(db: DB, n: NumberRow, call: CallRow, reason: string): Promise<HandoffPlan> {
  const lang = spokenLang(callLang(n))
  if (n.forward_number && isOpen(n.business_hours, n.timezone)) {
    await save(db, call.id, { outcome: betterOutcome(call.outcome, 'forwarded'), forwarded_to: n.forward_number, handoff_reason: reason.slice(0, 300), transcript: appendTranscript(call.transcript, 'bot', ctext(lang, 'connecting')) })
    return { kind: 'forward', to: n.forward_number, say: ctext(lang, 'connecting') }
  }
  const taskId = await createCallbackTask(db, n, call, reason)
  const fx = (call.state || {}) as Effects
  const agreed = [...(fx.agreed || []), ctext(lang, 'agreed_callback')]
  await save(db, call.id, {
    outcome: betterOutcome(call.outcome, 'callback'), handoff_reason: reason.slice(0, 300), callback_task_id: taskId,
    state: { ...call.state, agreed }, transcript: appendTranscript(call.transcript, 'bot', ctext(lang, 'callback')),
  })
  return { kind: 'callback', say: ctext(lang, 'callback'), taskId }
}

export async function createCallbackTask(db: DB, n: NumberRow, call: CallRow, reason: string, kind: 'callback' | 'voicemail' = 'callback'): Promise<string | null> {
  if (call.callback_task_id) return call.callback_task_id
  const lang = await messageLang(db, n.user_id)
  const fx = (call.state || {}) as Effects
  const name = fx.caller_name || call.from_number || '—'
  const assignee = await pickCallbackOwner({ ownerId: n.user_id, numberAssignee: n.callback_assignee_id })
  const { data, error } = await db.from('crm_tasks').insert({
    user_id: n.user_id,
    title: ctext(lang, kind === 'voicemail' ? 'task_voicemail' : 'task_callback', { name }).slice(0, 200),
    description: ctext(lang, kind === 'voicemail' ? 'task_voicemail_desc' : 'task_callback_desc', {
      phone: call.from_number || '', reason: reason.slice(0, 600), number: n.phone_number, link: callPageUrl(call.id),
    }).slice(0, 4000),
    priority: 'high', due_at: new Date(Date.now() + 60 * 60_000).toISOString(), assignee_id: assignee, contact_id: call.contact_id, kind: 'task',
  }).select('id').maybeSingle()
  if (error) { console.error('[voice] callback task failed:', error.message); return null }
  return (data as { id: string } | null)?.id || null
}

/** One thing the caller said (final speech-to-text result). */
export async function callerSaid(db: DB, n: NumberRow, call: CallRow, text: string): Promise<TurnResult> {
  const lang = spokenLang(callLang(n))
  let transcript = appendTranscript(call.transcript, 'caller', text)
  const wrap = mustWrapUp({ elapsedSec: elapsedSeconds(call.started_at), maxCallMinutes: n.max_call_minutes, minutesLeftAtStart: Number(call.state?.minutes_left_at_start ?? Infinity) })
  if (wrap) {
    const say = ctext(lang, 'max_duration')
    await save(db, call.id, { transcript: appendTranscript(appendTranscript(transcript, 'system', wrap), 'bot', say), turns: call.turns + 1, outcome: betterOutcome(call.outcome, wrap === 'cap' ? 'cap_reached' : 'answered') })
    return { next: 'end', say }
  }
  if (n.handoff_on_request && wantsHuman(text, n.handoff_keywords || [])) {
    await save(db, call.id, { transcript, turns: call.turns + 1 })
    const plan = await planHandoff(db, n, { ...call, transcript }, 'caller_request')
    return { next: 'handoff', plan, say: plan.say }
  }
  const fx: Effects = { agreed: [], ...(call.state || {}) } as Effects
  fx.agreed = Array.isArray(fx.agreed) ? [...fx.agreed] : []
  const out = await aiTurn({
    ctx: { db, ownerId: n.user_id, lang, callerPhone: call.from_number || '', contactId: call.contact_id, number: n },
    lang: callLang(n), timezone: n.timezone || 'UTC', business: (n.business_name || '').trim() || n.label || '',
    instructions: n.instructions, canAnswerKb: n.can_answer_kb, transcript, utterance: text, effects: fx,
  })
  if (out.say) transcript = appendTranscript(transcript, 'bot', out.say)
  const patch: Partial<CallRow> = {
    transcript, turns: call.turns + 1, empty_turns: 0, state: { ...call.state, ...fx },
    outcome: fx.outcome ? betterOutcome(call.outcome, fx.outcome) : betterOutcome(call.outcome, 'answered'),
    ...(fx.appointment_id ? { appointment_id: fx.appointment_id } : {}),
    ...(fx.order_id ? { order_id: fx.order_id } : {}),
    ...(fx.deal_id ? { deal_id: fx.deal_id } : {}),
  }
  await save(db, call.id, patch)
  const updated = { ...call, ...patch } as CallRow
  if (out.action === 'handoff') {
    const plan = await planHandoff(db, n, updated, out.handoffReason || 'ai')
    return { next: 'handoff', plan, say: [out.say, plan.say].filter(Boolean).join(' ') }
  }
  if (out.action === 'end') return { next: 'end', say: out.say || ctext(lang, 'goodbye') }
  return { next: 'listen', say: out.say }
}

/** Nothing recognised: ask again, then hang up after MAX_EMPTY_TURNS silences. */
export async function callerSilent(db: DB, n: NumberRow, call: CallRow): Promise<TurnResult> {
  const lang = spokenLang(callLang(n))
  const empties = call.empty_turns + 1
  if (empties > MAX_EMPTY_TURNS) {
    const say = ctext(lang, 'goodbye_silence')
    await save(db, call.id, { empty_turns: empties, transcript: appendTranscript(call.transcript, 'bot', say), outcome: betterOutcome(call.outcome, call.turns ? 'answered' : 'abandoned') })
    return { next: 'end', say }
  }
  const say = ctext(lang, 'reprompt')
  await save(db, call.id, { empty_turns: empties, transcript: appendTranscript(call.transcript, 'bot', say) })
  return { next: 'listen', say }
}

/** The forwarded leg finished: not answered → callback task. */
export async function dialFinished(db: DB, n: NumberRow, call: CallRow, status: string): Promise<{ answered: boolean; say: string }> {
  const answered = ['completed', 'answered'].includes(status)
  if (answered) return { answered, say: '' }
  const lang = spokenLang(callLang(n))
  const taskId = await createCallbackTask(db, n, call, `forward_${status || 'no_answer'}`)
  const fx = (call.state || {}) as Effects
  await save(db, call.id, {
    outcome: 'callback', callback_task_id: taskId, state: { ...call.state, agreed: [...(fx.agreed || []), ctext(lang, 'agreed_callback')] },
    transcript: appendTranscript(appendTranscript(call.transcript, 'system', `forward_${status}`), 'bot', ctext(lang, 'callback')),
  })
  return { answered, say: ctext(lang, 'callback') }
}

export async function voicemailLeft(db: DB, n: NumberRow, call: CallRow, rec: { sid?: string | null; url?: string | null; seconds?: number | null }) {
  const updated = { ...call, voicemail: true, outcome: 'voicemail' as CallOutcome, recording_sid: rec.sid || call.recording_sid, recording_url: rec.url || call.recording_url, recording_seconds: rec.seconds ?? call.recording_seconds }
  const taskId = await createCallbackTask(db, n, updated, 'voicemail', 'voicemail')
  await save(db, call.id, { voicemail: true, outcome: 'voicemail', recording_sid: updated.recording_sid, recording_url: updated.recording_url, recording_seconds: updated.recording_seconds, callback_task_id: taskId })
}

/** Provider says the call is over. */
export async function callEnded(db: DB, provider: 'twilio' | 'vonage', providerCallId: string, p: { seconds?: number | null; failed?: boolean }) {
  const call = await callByProviderId(db, provider, providerCallId)
  if (!call || call.status !== 'in_progress') return
  const seconds = Number.isFinite(Number(p.seconds)) && Number(p.seconds) >= 0 ? Math.round(Number(p.seconds)) : elapsedSeconds(call.started_at)
  await save(db, call.id, {
    status: p.failed ? 'failed' : 'completed', ended_at: new Date().toISOString(), duration_seconds: seconds,
    outcome: call.outcome || (call.turns > 0 ? 'answered' : 'abandoned'),
  })
}

export async function recordingReady(db: DB, provider: 'twilio' | 'vonage', providerCallId: string, rec: { sid?: string | null; url: string; seconds?: number | null }) {
  const call = await callByProviderId(db, provider, providerCallId)
  if (!call) return
  await save(db, call.id, { recording_sid: rec.sid || call.recording_sid, recording_url: rec.url, recording_seconds: rec.seconds ?? call.recording_seconds })
}

export async function markRecordingStarted(db: DB, call: CallRow) {
  await save(db, call.id, { state: { ...call.state, recording_started: true } })
}

export { asLang }
