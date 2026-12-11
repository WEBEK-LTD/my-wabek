import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { readRawBody } from '@/lib/raw-body'
import { verifyBody, voiceServiceConfig, SIG_HEADER, TS_HEADER } from '@/lib/voice-video/service-auth'
import { pollVideo, type VideoRow } from '@/lib/voice-video/video/jobs'

export const config = { api: { bodyParser: false } }

// POST /api/ai-videos/render-callback — the render service finished a job
// ({ job_id, status: 'done' | 'failed', error? }). Signed with VOICE_SERVICE_SECRET.
// The video is then checked in storage exactly like the cron's poll.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const svc = await voiceServiceConfig()
  if (!svc) return res.status(503).end()
  const raw = (await readRawBody(req, 16 * 1024)).toString('utf-8')
  if (!verifyBody(svc.secret, req.headers[TS_HEADER], raw, req.headers[SIG_HEADER])) return res.status(401).end()
  let body: { job_id?: string } = {}
  try { body = JSON.parse(raw) } catch { return res.status(400).end() }
  if (!body.job_id || !/^[0-9a-f-]{36}$/i.test(body.job_id)) return res.status(400).end()
  const db = supabaseAdmin()
  const { data } = await db.from('ai_videos').select('*').eq('id', body.job_id).eq('status', 'rendering').maybeSingle()
  if (data) await pollVideo(db, data as VideoRow)
  return res.status(200).json({ ok: true })
}
