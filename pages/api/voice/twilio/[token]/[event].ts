import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleTwilio, TWILIO_EVENTS, type TwilioEvent } from '@/lib/voice-video/voice/twilio-handler'

// Twilio Programmable Voice webhooks (form-encoded POST, X-Twilio-Signature).
// See lib/voice-video/voice/twilio-handler.ts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const event = String(req.query.event || '') as TwilioEvent
  if (!(TWILIO_EVENTS as readonly string[]).includes(event)) return res.status(404).end()
  try {
    const out = await handleTwilio(supabaseAdmin(), req, String(req.query.token || ''), event)
    if (out.xml) { res.setHeader('Content-Type', 'text/xml; charset=utf-8'); return res.status(out.status).send(out.xml) }
    return res.status(out.status).end()
  } catch (e) {
    console.error('[voice] twilio webhook failed:', (e as Error)?.message)
    // Never leave the caller in silence: a short apology and hang up.
    res.setHeader('Content-Type', 'text/xml; charset=utf-8')
    return res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>')
  }
}
