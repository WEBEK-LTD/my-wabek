import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { appBaseUrl } from '@/lib/email'
import { withTimeout } from '@/lib/raw-body'
import { parseInfobipInbound, parseTwilioInbound, verifyTwilioSignature, type InboundMessage } from '@/lib/channels/core'
import { accountByToken, askAgain, handleChannelInbound, secretOf } from '@/lib/channels/server'

// Inbound SMS of one connected number.
//   Twilio  — the number's "A message comes in" webhook (HTTP POST, form encoded),
//             verified with X-Twilio-Signature and the account's Auth Token.
//             Answers an empty TwiML <Response/> (no auto-reply).
//   Infobip — "forward to URL" JSON; Infobip does not sign: the 48-hex token
//             in the URL is the secret.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const acc = await accountByToken(db, String(req.query.token || ''))
  if (!acc || acc.channel !== 'sms') return res.status(404).json({ error: 'Not found' })

  let msgs: InboundMessage[] = []
  if (acc.provider === 'twilio') {
    const form = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, string>
    // Twilio signs the exact URL it called.
    const url = `${appBaseUrl()}${req.url || ''}`
    if (!verifyTwilioSignature(secretOf(acc, 'auth_token') || '', url, form, req.headers['x-twilio-signature'])) {
      console.error('[channels/sms] Twilio signature mismatch')
      return res.status(403).json({ error: 'Invalid signature' })
    }
    const m = parseTwilioInbound(form)
    if (m) msgs = [m]
  } else {
    msgs = parseInfobipInbound(req.body)
  }
  let again = false
  for (const m of msgs.slice(0, 50)) {
    const outcome = await withTimeout(handleChannelInbound(acc, m).catch(e => { console.error('[channels/sms]', (e as Error)?.message); return 'failed' as const }), 8000, 'failed' as const)
    if (askAgain(outcome, m)) again = true
  }
  // Not stored: the provider sends it again (Twilio: to the number's fallback URL).
  if (again) return res.status(503).json({ error: 'Not stored yet, send again' })
  if (acc.provider === 'twilio') {
    res.setHeader('Content-Type', 'text/xml')
    return res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>')
  }
  return res.status(200).json({ ok: true })
}
