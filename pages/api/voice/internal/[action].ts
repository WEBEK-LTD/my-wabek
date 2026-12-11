import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { readRawBody } from '@/lib/raw-body'
import { verifyBody, voiceServiceConfig, SIG_HEADER, TS_HEADER } from '@/lib/voice-video/service-auth'
import { handleStream, STREAM_ACTIONS, type StreamAction } from '@/lib/voice-video/voice/stream-handler'

export const config = { api: { bodyParser: false } }

// Called by the separate real-time voice-service only (signed with VOICE_SERVICE_SECRET).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const action = String(req.query.action || '') as StreamAction
  if (!(STREAM_ACTIONS as readonly string[]).includes(action)) return res.status(404).end()
  const svc = await voiceServiceConfig()
  if (!svc) return res.status(503).json({ error: 'voice service not configured' })
  const raw = (await readRawBody(req, 64 * 1024)).toString('utf-8')
  if (!verifyBody(svc.secret, req.headers[TS_HEADER], raw, req.headers[SIG_HEADER])) return res.status(401).json({ error: 'bad signature' })
  let body: Record<string, unknown> = {}
  try { body = JSON.parse(raw || '{}') } catch { return res.status(400).json({ error: 'bad json' }) }
  try {
    const out = await handleStream(supabaseAdmin(), action, body)
    return res.status(out.status).json(out.json)
  } catch (e) {
    console.error('[voice] internal failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'failed', next: 'end' })
  }
}
