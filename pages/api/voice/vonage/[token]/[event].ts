import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { readRawBody } from '@/lib/raw-body'
import { handleVonage, VONAGE_EVENTS, type VonageEvent } from '@/lib/voice-video/voice/vonage-handler'

export const config = { api: { bodyParser: false } }

// Vonage Voice API webhooks (answer / event / input …), JSON NCCO responses.
// See lib/voice-video/voice/vonage-handler.ts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).end()
  const event = String(req.query.event || '') as VonageEvent
  if (!(VONAGE_EVENTS as readonly string[]).includes(event)) return res.status(404).end()
  try {
    const raw = req.method === 'POST' ? (await readRawBody(req, 256 * 1024)).toString('utf-8') : ''
    const out = await handleVonage(supabaseAdmin(), req, raw, String(req.query.token || ''), event)
    if (out.ncco) return res.status(out.status).json(out.ncco)
    return res.status(out.status).end()
  } catch (e) {
    console.error('[voice] vonage webhook failed:', (e as Error)?.message)
    return res.status(200).json([])
  }
}
