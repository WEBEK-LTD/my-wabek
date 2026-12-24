// The call lifecycle, shared by every transport (Twilio webhooks, Vonage
// webhooks, the real-time voice-service). Transports only turn the results
// into TwiML / NCCO / JSON.
import { randomBytes } from 'crypto'
import { isAccountSuspended } from '@/lib/account-state'
import { appBaseUrl } from '@/lib/email'
import { messageLang } from '@/lib/appointments/messaging'
import { check, loadSettings, planAccess, minutesLeft, getCredential, findOrCreateContact, type DB } from '../server'
import { ctext, asLang } from '../texts'
import { appendTranscript, isOpen, openingDecision, openingLine, disclosureLine, wantsHuman, callerNumber, handoffCode, spokenNumber, mustWrapUp, elapsedSeconds, MAX_EMPTY_TURNS, type Opening } from './rules'
import { spokenLang, isCallLanguage, type CallLanguage } from './languages'
import { aiTurn } from './brain'
import { pickCallbackOwner, recordConsentEvent } from '../adapters'
import { betterOutcome, type CallRow, type NumberRow, type CallOutcome } from './types'
import type { SpeakOpts } from './tts'
import { learnPhone, type Effects, type ToolCtx } from './tools'

export const NUMBER_COLS = '*'
export const newWebhookToken = () => randomBytes(24).toString('base64url')
export const callPageUrl = (id: string) => `${appBaseUrl()}/dashboard/voice-bot/calls/${id}`

/** The number to reach the caller on: their own, or the one they said when it is hidden. */
export const callerPhone = (call: Pick<CallRow, 'from_number' | 'state'>): string => call.from_number || call.state?.caller_phone || ''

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
  const from = callerNumber(p.from)
  // A call for this number reached us: it is wired to WABEK (Vonage URLs are pasted by hand).
  if (!n.webhook_configured_at && p.to.replace(/\D/g, '') === n.phone_number.replace(/\D/g, '')) void db.from('voice_numbers').update({ webhook_configured_at: new Date().toISOString() }).eq('id', n.id).then(() => undefined, () => undefined)
  const existing = await callByProviderId(db, p.provider, p.providerCallId)
  const [settings, access, suspended] = await Promise.all([loadSettings(db, n.user_id), planAccess(n.user_id), isAccountSuspended(n.user_id)])
  const left = existing ? Number(existing.state?.minutes_left_at_start ?? Infinity) : await minutesLeft(db, n.user_id, access, settings)
  const opening = openingDecision({
    enabled: settings.voice_enabled && !suspended, numberActive: n.is_active, planAllows: access.voice, minutesLeft: left,
    open: isOpen(n.business_hours, n.timezone), afterHours: n.after_hours_action, forwardNumber: n.forward_number,
  })
  const business = (n.business_name || '').trim() || n.label || ''
  const line = opening.kind === 'unavailable' ? ctext(lang, 'unavailable')
    : opening.kind === 'voicemail' ? `${disclosureLine(lang, { business, disclosure: n.disclosure_text, recording: true })} ${ctext(lang, 'after_hours_voicemail')}${from ? '' : ` ${ctext(lang, 'leave_number')}`}`
    : opening.kind === 'forward' ? ctext(lang, 'connecting')
    : openingLine(lang, { business, disclosure: n.disclosure_text, greeting: n.greeting, recording: n.record_calls })
  if (existing) return { call: existing, opening, line, existing: true }

  const contactId = !from ? null : await findOrCreateContact(db, n.user_id, from, null, null, { source: 'other', source_detail: { channel: 'phone_call' } }).catch(() => null)
  const outcome: CallOutcome | null = opening.kind === 'unavailable' ? opening.outcome : opening.kind === 'forward' ? 'forwarded' : null
  let transcript = appendTranscript([], 'bot', line)
  if (opening.kind === 'unavailable') transcript = appendTranscript(transcript, 'system', opening.outcome)
  const row = {
    user_id: n.user_id, number_id: n.id, provider: p.provider, provider_call_id: p.providerCallId, direction: 'inbound',
    from_number: from, to_number: p.to || n.phone_number, contact_id: contactId, status: 'in_progress', outcome,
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

export type HandoffPlan = { kind: 'forward'; to: string; say: string } | { kind: 'callback'; say: string; taskId: string | null } | /** The number is hidden: ask for one first. */ { kind: 'ask'; say: string }
export type TurnResult =
  | { next: 'listen'; say: string }
  | { next: 'end'; say: string }
  | { next: 'handoff'; plan: Exclude<HandoffPlan, { kind: 'ask' }>; say: string }

/** Forward to the team during business hours, otherwise a callback task. */
export async function planHandoff(db: DB, n: NumberRow, call: CallRow, reason: string): Promise<HandoffPlan> {
  const lang = spokenLang(callLang(n))
  if (n.forward_number && isOpen(n.business_hours, n.timezone)) {
    await save(db, call.id, { outcome: betterOutcome(call.outcome, 'forwarded'), forwarded_to: n.forward_number, handoff_reason: reason.slice(0, 300), transcript: appendTranscript(call.transcript, 'bot', ctext(lang, 'connecting')) })
    return { kind: 'forward', to: n.forward_number, say: ctext(lang, 'connecting') }
  }
  return callbackPlan(db, n, call, reason, { handoff_reason: reason.slice(0, 300), outcome: betterOutcome(call.outcome, 'callback') })
}

/** The task for the team is made at once; a caller with a hidden number is then asked for one (once). */
async function callbackPlan(db: DB, n: NumberRow, call: CallRow, reason: string, patch: Partial<CallRow>): Promise<Exclude<HandoffPlan, { kind: 'forward' }>> {
  const lang = spokenLang(callLang(n))
  const taskId = await createCallbackTask(db, n, call, reason)
  const ask = !callerPhone(call) && !call.state?.asked_number
  const say = ctext(lang, ask ? 'ask_number' : callerPhone(call) ? 'callback' : 'callback_no_number')
  const agreed = [...(call.state?.agreed || []), ...(callerPhone(call) ? [ctext(lang, 'agreed_callback')] : [])]
  await save(db, call.id, { ...patch, callback_task_id: taskId, state: { ...call.state, agreed, ...(ask ? { asked_number: true } : {}) }, transcript: appendTranscript(patch.transcript || call.transcript, 'bot', say) })
  return ask ? { kind: 'ask', say } : { kind: 'callback', say, taskId }
}

/** The answer to "which number can we call you on?" (null = silence): completes the task and ends the call. */
async function numberGiven(db: DB, n: NumberRow, call: CallRow, text: string | null): Promise<TurnResult> {
  const lang = spokenLang(callLang(n))
  const fx = effectsOf(call)
  const ctx = toolCtx(db, n, call, fx)
  const known = !!text && await learnPhone(ctx, fx, spokenNumber(text))
  if (call.callback_task_id && text) {
    await addToTask(db, call.callback_task_id, known ? ctx.callerPhone : `\u201C${text.slice(0, 300)}\u201D`, ctx.contactId)
  }
  const say = ctext(lang, known ? 'callback' : 'callback_no_number')
  await save(db, call.id, {
    contact_id: ctx.contactId, turns: call.turns + (text ? 1 : 0), state: { ...call.state, ...fx, agreed: [...fx.agreed, ...(known ? [ctext(lang, 'agreed_callback')] : [])] },
    transcript: appendTranscript(text ? appendTranscript(call.transcript, 'caller', text) : call.transcript, 'bot', say),
  })
  return { next: 'end', say }
}

/** One more line on the call's task (a second reason, the number the caller gave). */
async function addToTask(db: DB, id: string, line: string, contactId: string | null) {
  const { data } = await db.from('crm_tasks').select('description, contact_id').eq('id', id).maybeSingle()
  const t = data as { description: string | null; contact_id: string | null } | null
  if (!t || (t.description || '').includes(line)) return
  await db.from('crm_tasks').update({ description: [t.description, line].filter(Boolean).join('\n').slice(0, 4000), contact_id: t.contact_id || contactId }).eq('id', id)
}

export async function createCallbackTask(db: DB, n: NumberRow, call: CallRow, reason: string, kind: 'callback' | 'voicemail' | 'lead' = 'callback'): Promise<string | null> {
  const lang = await messageLang(db, n.user_id)
  const phone = callerPhone(call) || ctext(lang, 'hidden_number')
  const code = handoffCode(reason)
  // "The team did not answer" says little: also what the caller wanted.
  const first = code === 'no_answer' && call.handoff_reason && !handoffCode(call.handoff_reason) ? ` ${call.handoff_reason}` : ''
  const description = ctext(lang, `task_${kind}_desc`, {
    phone, reason: `${code ? ctext(lang, `reason_${code}`) : reason.slice(0, 1500)}${first}`, number: n.phone_number, link: callPageUrl(call.id),
  }).slice(0, 4000)
  if (call.callback_task_id) { await addToTask(db, call.callback_task_id, description, call.contact_id); return call.callback_task_id }
  const assignee = await pickCallbackOwner({ ownerId: n.user_id, numberAssignee: n.callback_assignee_id })
  const { data, error } = await db.from('crm_tasks').insert({
    user_id: n.user_id,
    title: ctext(lang, `task_${kind}`, { name: call.state?.caller_name || phone }).slice(0, 200),
    description, priority: 'high', due_at: new Date(Date.now() + 60 * 60_000).toISOString(), assignee_id: assignee, contact_id: call.contact_id, kind: 'task',
  }).select('id').maybeSingle()
  if (error) { console.error('[voice] callback task failed:', error.message); return null }
  return (data as { id: string } | null)?.id || null
}

const effectsOf = (call: CallRow): Effects => ({ ...(call.state || {}), agreed: Array.isArray(call.state?.agreed) ? [...call.state.agreed] : [] }) as Effects

/** What the bot may use on this call. `call` follows a task made on the way. */
function toolCtx(db: DB, n: NumberRow, call: CallRow, fx: Effects): ToolCtx {
  const ctx: ToolCtx = {
    db, ownerId: n.user_id, lang: spokenLang(callLang(n)), callerPhone: callerPhone(call), contactId: call.contact_id, number: n, canHandOff: n.handoff_on_request,
    leadTask: async request => {
      call.callback_task_id = await createCallbackTask(db, n, { ...call, contact_id: ctx.contactId, state: { ...call.state, ...fx } }, request, 'lead')
      return !!call.callback_task_id
    },
  }
  return ctx
}

/** Hand the caller over: `said` = what the bot already says in this turn. */
async function handOff(db: DB, n: NumberRow, call: CallRow, reason: string, said = ''): Promise<TurnResult> {
  const plan = await planHandoff(db, n, call, reason)
  const say = [said, plan.say].filter(Boolean).join(' ')
  return plan.kind === 'ask' ? { next: 'listen', say } : { next: 'handoff', plan, say }
}

/** One thing the caller said (final speech-to-text result). */
export async function callerSaid(db: DB, n: NumberRow, call: CallRow, text: string): Promise<TurnResult> {
  if (call.state?.asked_number) return numberGiven(db, n, call, text)
  const lang = spokenLang(callLang(n))
  let transcript = appendTranscript(call.transcript, 'caller', text)
  const wrap = mustWrapUp({ elapsedSec: elapsedSeconds(call.started_at), maxCallMinutes: n.max_call_minutes, minutesLeftAtStart: Number(call.state?.minutes_left_at_start ?? Infinity) })
  if (wrap) {
    // The summary on WhatsApp is only promised when one will be sent.
    const say = ctext(lang, n.followup_enabled && callerPhone(call) ? 'max_duration' : 'max_duration_plain')
    await save(db, call.id, { transcript: appendTranscript(appendTranscript(transcript, 'system', wrap), 'bot', say), turns: call.turns + 1, outcome: betterOutcome(call.outcome, wrap === 'cap' ? 'cap_reached' : 'answered') })
    return { next: 'end', say }
  }
  if (n.handoff_on_request && wantsHuman(text, n.handoff_keywords || [])) {
    await save(db, call.id, { transcript, turns: call.turns + 1 })
    return handOff(db, n, { ...call, transcript, turns: call.turns + 1 }, 'caller_request')
  }
  const live = { ...call }
  const fx = effectsOf(call)
  const ctx = toolCtx(db, n, live, fx)
  const out = await aiTurn({
    ctx, lang: callLang(n), timezone: n.timezone || 'UTC', business: (n.business_name || '').trim() || n.label || '',
    instructions: n.instructions, canAnswerKb: n.can_answer_kb, transcript, utterance: text, effects: fx,
  })
  if (out.say) transcript = appendTranscript(transcript, 'bot', out.say)
  const patch: Partial<CallRow> = {
    transcript, turns: call.turns + 1, empty_turns: 0, state: { ...call.state, ...fx },
    outcome: fx.outcome ? betterOutcome(call.outcome, fx.outcome) : betterOutcome(call.outcome, 'answered'),
    ...(fx.appointment_id ? { appointment_id: fx.appointment_id } : {}),
    ...(fx.order_id ? { order_id: fx.order_id } : {}),
    ...(fx.deal_id ? { deal_id: fx.deal_id } : {}),
    contact_id: ctx.contactId, callback_task_id: live.callback_task_id,
  }
  await save(db, call.id, patch)
  const updated = { ...call, ...patch } as CallRow
  if (out.action === 'handoff') {
    return handOff(db, n, updated, out.handoffReason || 'ai', out.say)
  }
  if (out.action === 'end') return { next: 'end', say: out.say || ctext(lang, 'goodbye') }
  return { next: 'listen', say: out.say }
}

/** Nothing recognised: ask again, then hang up after MAX_EMPTY_TURNS silences. */
export async function callerSilent(db: DB, n: NumberRow, call: CallRow): Promise<TurnResult> {
  if (call.state?.asked_number) return numberGiven(db, n, call, null)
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
export async function dialFinished(db: DB, n: NumberRow, call: CallRow, status: string): Promise<{ answered: boolean; say: string; /** Asks for a number to call back on: listen for it. */ listen?: boolean }> {
  const answered = ['completed', 'answered'].includes(status)
  if (answered) return { answered, say: '' }
  const reason = `forward_${status || 'no_answer'}`
  const plan = await callbackPlan(db, n, call, reason, { outcome: 'callback', transcript: appendTranscript(call.transcript, 'system', reason) })
  return { answered, say: plan.say, listen: plan.kind === 'ask' }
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
