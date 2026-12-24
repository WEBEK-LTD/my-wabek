// Phone numbers (dashboard) — create / update rules shared by the API routes.
import { check, getCredential, VvError, type Ctx } from '../server'
import { voiceServiceConfig } from '../service-auth'
import { parseNumberInput } from './number-input'
import { newWebhookToken } from './engine'
import { twilioUrl } from './twilio-handler'
import { vonageUrl } from './vonage-handler'
import type { NumberRow } from './types'

/** Public shape (the webhook token is shown only as the URLs to paste). */
export function numberOut(n: NumberRow) {
  const { webhook_token, ...rest } = n
  return {
    ...rest,
    webhooks: n.provider === 'twilio'
      ? { voice_url: twilioUrl(webhook_token, 'incoming'), status_url: twilioUrl(webhook_token, 'status') }
      : { answer_url: vonageUrl(webhook_token, 'answer'), event_url: vonageUrl(webhook_token, 'event') },
  }
}

/** Requirements of a configuration that would be switched on; returns the missing piece or null. */
export async function missingFor(c: Ctx, n: Pick<NumberRow, 'provider' | 'mode' | 'tts_provider' | 'elevenlabs_voice_id' | 'is_active'>): Promise<string | null> {
  if (!(await getCredential(c.db, c.userId, n.provider))) return `${n.provider}_keys`
  if (n.tts_provider === 'elevenlabs' || n.mode === 'stream') {
    if (!(await getCredential(c.db, c.userId, 'elevenlabs'))) return 'elevenlabs_keys'
    if (!n.elevenlabs_voice_id) return 'elevenlabs_voice_id'
  }
  if (n.mode === 'stream') {
    if (!(await voiceServiceConfig())) return 'voice_service'
    if (!(await getCredential(c.db, c.userId, 'deepgram'))) return 'deepgram_keys'
  }
  return null
}

const REASONS = { ai: 'The text must say that it is an AI', recording: 'The text must say that the call is recorded' }
const refused = (p: { field: string; reason?: keyof typeof REASONS }) =>
  new VvError(400, p.reason ? `disclosure_${p.reason}` : 'invalid_field', p.reason ? REASONS[p.reason] : 'Invalid value', { field: p.field })

export async function createNumber(c: Ctx, body: Record<string, unknown>): Promise<NumberRow> {
  const p = parseNumberInput(body, { partial: false, recordCalls: body.record_calls === true })
  if (!p.ok) throw refused(p)
  const { count } = await c.db.from('voice_numbers').select('id', { count: 'exact', head: true }).eq('user_id', c.userId)
  if (c.access.maxNumbers >= 0 && (count || 0) >= c.access.maxNumbers) throw new VvError(403, 'plan_limit', 'Your plan’s phone number limit is reached', { limit: c.access.maxNumbers })
  const row = { ...p.values, is_active: false, user_id: c.userId, webhook_token: newWebhookToken(), created_by: c.actorId }
  const ins = await c.db.from('voice_numbers').insert(row).select('*').single()
  if (ins.error && (ins.error as { code?: string }).code === '23505') throw new VvError(409, 'duplicate', 'This number is already connected')
  return check(ins) as NumberRow
}

export async function updateNumber(c: Ctx, cur: NumberRow, body: Record<string, unknown>): Promise<NumberRow> {
  const p = parseNumberInput(body, { partial: true, recordCalls: cur.record_calls })
  if (!p.ok) throw refused(p)
  delete p.values.provider
  // Another number: at the provider it still has to be pointed at WABEK.
  if (p.values.phone_number && p.values.phone_number !== cur.phone_number) Object.assign(p.values, { webhook_configured_at: null, provider_number_id: null })
  const next = { ...cur, ...p.values } as NumberRow
  if (next.is_active) {
    const missing = await missingFor(c, next)
    if (missing) throw new VvError(409, 'setup_incomplete', 'Finish the setup before switching the number on', { missing })
  }
  // A custom disclosure must keep mentioning the recording when recording is switched on later.
  if ('record_calls' in p.values && next.record_calls && next.disclosure_text) {
    const again = parseNumberInput({ disclosure_text: next.disclosure_text, record_calls: true }, { partial: true })
    if (!again.ok) throw refused(again)
  }
  const upd = await c.db.from('voice_numbers').update({ ...p.values, updated_at: new Date().toISOString() }).eq('id', cur.id).eq('user_id', c.userId).select('*').single()
  if (upd.error && (upd.error as { code?: string }).code === '23505') throw new VvError(409, 'duplicate', 'This number is already connected')
  return check(upd) as NumberRow
}
