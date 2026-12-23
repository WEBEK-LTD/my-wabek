// After a call: meter the minutes, copy the recording to private storage,
// summarise, put the call on the contact's CRM timeline (a note with the
// summary, what was agreed and a link to the transcript + recording) and send
// the follow-up WhatsApp message. Runs from the cron (lib/voice-video/cron.ts).
import { uploadCrmFile } from '@/lib/crm-support/crm-storage'
import { messageLang, pickInstance, sendCustomerText } from '@/lib/appointments/messaging'
import { getCredential, loadSettings, ratesOf, reserveUsage, type DB } from '../server'
import { billableMinutes, monthKey } from '../plan'
import { estimateVoice } from '../costs'
import { ctext, fmtDuration } from '../texts'
import { spokenLang } from './languages'
import { summarizeCall } from '../adapters'
import { sendFailure } from '../video/sending'
import { callerPhone, callPageUrl, callLang } from './engine'
import { twilioDownloadRecording, vonageDownloadRecording, type TwilioCreds, type VonageCreds } from './telephony'
import type { CallRow, NumberRow } from './types'

export const MAX_ATTEMPTS = 5

export async function copyRecording(db: DB, call: CallRow): Promise<string | null> {
  if (!call.recording_url || call.recording_path) return call.recording_path
  let audio: Buffer | null = null
  if (call.provider === 'twilio') {
    const c = (await getCredential(db, call.user_id, 'twilio')) as TwilioCreds | null
    if (c) audio = await twilioDownloadRecording(c, call.recording_url)
  } else {
    const c = (await getCredential(db, call.user_id, 'vonage')) as VonageCreds | null
    if (c) audio = await vonageDownloadRecording(c, call.recording_url)
  }
  if (!audio || audio.length < 100) return null
  const path = `${call.user_id}/voice/${call.id}.mp3`
  return (await uploadCrmFile(path, audio, 'audio/mpeg', { upsert: true })) ? path : null
}

export async function processCall(db: DB, call: CallRow): Promise<void> {
  const { data: nRow } = call.number_id ? await db.from('voice_numbers').select('*').eq('id', call.number_id).maybeSingle() : { data: null }
  const n = nRow as NumberRow | null
  const settings = await loadSettings(db, call.user_id)
  const patch: Partial<CallRow> = {}

  // 1. Minutes (the provider's duration; once per call).
  const minutes = billableMinutes(call.duration_seconds)
  if (minutes > 0 && !call.billable_minutes) {
    const est = estimateVoice(ratesOf(settings), { minutes, elevenlabs: n?.tts_provider === 'elevenlabs', recording: !!call.recording_url })
    await reserveUsage(db, call.user_id, 'voice_minutes', minutes, -1, { cost: est.total, month: monthKey(Date.parse(call.started_at)) })
    patch.billable_minutes = minutes
    patch.cost_estimate = est.total
  }

  // 2. Recording into private storage (the provider copy needs the account keys).
  if (call.recording_url && !call.recording_path) {
    const path = await copyRecording(db, call)
    if (path) patch.recording_path = path
  }

  // 3. Summary + what was agreed.
  const ownerLang = await messageLang(db, call.user_id)
  const talked = (call.transcript || []).some(e => e.role === 'caller')
  const summary = call.summary || (talked ? await summarizeCall({ ownerId: call.user_id, transcript: call.transcript, lang: ownerLang }) : '')
  const agreedList = Array.isArray(call.state?.agreed) ? (call.state.agreed as string[]) : []
  const agreed = agreedList.join('\n')
  patch.summary = summary || null
  patch.agreed = agreed || null

  // 4. CRM timeline: a note on the contact.
  if (call.contact_id && !call.note_id) {
    const outcome = ctext(ownerLang, `out_${call.outcome || 'answered'}` as 'out_answered')
    const body = [
      ctext(ownerLang, 'note_title', { duration: fmtDuration(call.duration_seconds), outcome }),
      summary ? ctext(ownerLang, 'note_summary', { summary }) : '',
      agreed ? ctext(ownerLang, 'note_agreed', { agreed: agreedList.join(' · ') }) : '',
      ctext(ownerLang, 'note_link', { link: callPageUrl(call.id) }),
    ].filter(Boolean).join('\n\n').slice(0, 5000)
    const { data: note, error } = await db.from('crm_notes').insert({ user_id: call.user_id, contact_id: call.contact_id, author_id: null, body }).select('id').maybeSingle()
    if (error) console.warn('[voice] note failed:', error.message)
    else if (note) patch.note_id = (note as { id: string }).id
  }

  // 5. Follow-up WhatsApp (what was agreed) to the caller.
  if (call.followup_status === 'pending') {
    if (!n || !n.followup_enabled || !talked || !callerPhone(call) || call.status === 'failed') {
      patch.followup_status = 'skipped'
    } else {
      const lang = spokenLang(callLang(n))
      const { data: contact } = call.contact_id ? await db.from('contacts').select('name').eq('id', call.contact_id).maybeSingle() : { data: null }
      const name = String(call.state?.caller_name || (contact as { name?: string } | null)?.name || ctext(lang, 'there'))
      const business = (n.business_name || '').trim() || n.label || ''
      const text = agreed ? ctext(lang, 'followup', { name, business, agreed }) : ctext(lang, 'followup_plain', { name, business })
      const instance = await pickInstance(db, call.user_id, n.followup_instance_id)
      const r = await sendCustomerText({
        db, userId: call.user_id, instance, phone: callerPhone(call), text, contactId: call.contact_id,
        template: n.followup_template_name ? { name: n.followup_template_name, lang: n.followup_template_lang || 'en', params: [name, (agreed || summary || '-').slice(0, 900)] } : undefined,
      })
      patch.followup_status = r.ok ? 'sent' : 'failed'
      patch.followup_error = r.ok ? null : sendFailure(r.code, r.error).reason.slice(0, 200)
      patch.followup_message_id = r.messageId || null
    }
  }

  // The recording may arrive a little after the call ends: wait for it (up to MAX_ATTEMPTS runs).
  const waitingRecording = !!(n?.record_calls || call.voicemail) && !call.recording_url && call.process_attempts < 2
  const recordingFailed = !!call.recording_url && !patch.recording_path && !call.recording_path && call.process_attempts + 1 < MAX_ATTEMPTS
  await db.from('voice_calls').update({
    ...patch,
    processed_at: waitingRecording || recordingFailed ? null : new Date().toISOString(),
    process_attempts: call.process_attempts + 1, error: null, updated_at: new Date().toISOString(),
  }).eq('id', call.id)
}
