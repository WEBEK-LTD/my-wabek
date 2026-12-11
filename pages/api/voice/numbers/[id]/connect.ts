import type { NextApiRequest, NextApiResponse } from 'next'
import { check, getCredential, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { twilioConfigureNumber, type TwilioCreds } from '@/lib/voice-video/voice/telephony'
import { twilioUrl } from '@/lib/voice-video/voice/twilio-handler'
import { numberOut } from '@/lib/voice-video/voice/numbers'
import type { NumberRow } from '@/lib/voice-video/voice/types'

/**
 * POST /api/voice/numbers/{id}/connect
 * Twilio: points the number's Voice URL and status callback at WABEK through
 * the account's Twilio API. Vonage: the answer / event URLs are pasted in the
 * Vonage application settings (returned by GET), nothing to call.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireVoiceVideo(req, res, 'voice', { write: true })
  if (!ctx) return
  const { db, userId } = ctx
  try {
    const n = check(await db.from('voice_numbers').select('*').eq('id', String(req.query.id || '')).eq('user_id', userId).maybeSingle()) as NumberRow | null
    if (!n) return res.status(404).json({ error: 'Not found' })
    if (n.provider !== 'twilio') return res.status(400).json({ error: 'Paste the URLs in your Vonage application', code: 'manual_setup' })
    const creds = (await getCredential(db, userId, 'twilio')) as TwilioCreds | null
    if (!creds) return res.status(409).json({ error: 'Add your Twilio keys first', code: 'setup_incomplete', missing: 'twilio_keys' })
    const r = await twilioConfigureNumber(creds, n.phone_number, { voice: twilioUrl(n.webhook_token, 'incoming'), status: twilioUrl(n.webhook_token, 'status') })
    if (!r.ok) return res.status(502).json({ error: r.error === 'number_not_in_account' ? 'This number is not in your Twilio account' : 'Twilio refused the change', code: r.error === 'number_not_in_account' ? 'number_not_in_account' : 'provider_error', detail: r.error })
    const upd = check(await db.from('voice_numbers').update({ provider_number_id: r.sid, webhook_configured_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', n.id).select('*').single()) as NumberRow
    return res.status(200).json({ number: numberOut(upd) })
  } catch (e) { return sendError(res, e) }
}
