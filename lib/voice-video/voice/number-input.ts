// Validation of a phone-number setup posted by the dashboard (pure).
import { hoursComplete, sanitizeWorkingHours, validTz } from '../../appointments/core'
import { isCallLanguage, TWILIO_VOICES, type CallLanguage } from './languages'
import { toE164, disclosureProblem } from './rules'

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const UUID = /^[0-9a-f-]{36}$/i

export type NumberInput = Record<string, unknown>
export type NumberParse = { ok: true; values: Record<string, unknown> } | { ok: false; field: string; /** What a refused disclosure lacks. */ reason?: 'ai' | 'recording' }

export function parseNumberInput(b: Record<string, unknown>, opts: { partial: boolean; recordCalls?: boolean }): NumberParse {
  const v: Record<string, unknown> = {}
  const has = (k: string) => opts.partial ? k in b : true
  if (has('provider')) { if (b.provider !== 'twilio' && b.provider !== 'vonage') return { ok: false, field: 'provider' }; v.provider = b.provider }
  if (has('phone_number')) { const p = toE164(b.phone_number); if (!p) return { ok: false, field: 'phone_number' }; v.phone_number = p }
  if ('label' in b) v.label = str(b.label, 80) || null
  if ('mode' in b) { if (b.mode !== 'gather' && b.mode !== 'stream') return { ok: false, field: 'mode' }; v.mode = b.mode }
  if ('is_active' in b) v.is_active = b.is_active === true
  if ('language' in b) { if (!isCallLanguage(b.language)) return { ok: false, field: 'language' }; v.language = b.language }
  if ('voice' in b) {
    const lang = (v.language || b.language) as CallLanguage | undefined
    const voice = str(b.voice, 80)
    if (voice && lang && !TWILIO_VOICES[lang]?.some(x => x.id === voice) && !/^[A-Za-z0-9._-]{2,80}$/.test(voice)) return { ok: false, field: 'voice' }
    v.voice = voice || null
  }
  if ('tts_provider' in b) { if (b.tts_provider !== 'provider' && b.tts_provider !== 'elevenlabs') return { ok: false, field: 'tts_provider' }; v.tts_provider = b.tts_provider }
  if ('elevenlabs_voice_id' in b) { const id = str(b.elevenlabs_voice_id, 40); if (id && !/^[A-Za-z0-9]{8,40}$/.test(id)) return { ok: false, field: 'elevenlabs_voice_id' }; v.elevenlabs_voice_id = id || null }
  if ('business_name' in b) v.business_name = str(b.business_name, 120) || null
  if ('greeting' in b) v.greeting = str(b.greeting, 500) || null
  if ('instructions' in b) v.instructions = str(b.instructions, 4000) || null
  if ('disclosure_text' in b) {
    const d = str(b.disclosure_text, 400)
    // A custom disclosure must still say it is an AI (and mention the recording when calls are recorded).
    const reason = d ? disclosureProblem(d, ('record_calls' in b) ? b.record_calls === true : !!opts.recordCalls) : null
    if (reason) return { ok: false, field: 'disclosure_text', reason }
    v.disclosure_text = d || null
  }
  if ('timezone' in b) { if (!validTz(b.timezone)) return { ok: false, field: 'timezone' }; v.timezone = b.timezone }
  if ('business_hours' in b) {
    if (!hoursComplete(b.business_hours)) return { ok: false, field: 'business_hours' }
    const hours = sanitizeWorkingHours(b.business_hours)
    // {} means open around the clock; a week with every day switched off keeps its (empty) days.
    v.business_hours = Object.keys(hours).length || !Object.keys(b.business_hours as object).length ? hours : { mon: [] }
  }
  if ('after_hours_action' in b) { if (!['ai', 'voicemail', 'forward'].includes(String(b.after_hours_action))) return { ok: false, field: 'after_hours_action' }; v.after_hours_action = b.after_hours_action }
  if ('forward_number' in b) {
    if (b.forward_number === null || b.forward_number === '') v.forward_number = null
    else { const p = toE164(b.forward_number); if (!p) return { ok: false, field: 'forward_number' }; v.forward_number = p }
  }
  if ('handoff_keywords' in b) {
    if (!Array.isArray(b.handoff_keywords)) return { ok: false, field: 'handoff_keywords' }
    v.handoff_keywords = Array.from(new Set(b.handoff_keywords.map(k => str(k, 40)).filter(k => k.length >= 2))).slice(0, 30)
  }
  if ('max_call_minutes' in b) { const n = Number(b.max_call_minutes); if (!Number.isInteger(n) || n < 1 || n > 60) return { ok: false, field: 'max_call_minutes' }; v.max_call_minutes = n }
  for (const k of ['handoff_on_request', 'record_calls', 'can_answer_kb', 'can_book', 'can_take_orders', 'can_capture_leads', 'followup_enabled']) if (k in b) v[k] = b[k] === true
  for (const k of ['booking_service_id', 'followup_instance_id', 'callback_assignee_id']) {
    if (!(k in b)) continue
    if (b[k] === null || b[k] === '') v[k] = null
    else if (typeof b[k] === 'string' && UUID.test(b[k] as string)) v[k] = b[k]
    else return { ok: false, field: k }
  }
  if ('followup_template_name' in b) { const t = str(b.followup_template_name, 512); if (t && !/^[a-z0-9_]{1,512}$/.test(t)) return { ok: false, field: 'followup_template_name' }; v.followup_template_name = t || null }
  if ('followup_template_lang' in b) { const t = str(b.followup_template_lang, 10); if (t && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(t)) return { ok: false, field: 'followup_template_lang' }; v.followup_template_lang = t || 'en' }
  return { ok: true, values: v }
}
