import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth, videoOut } from '@/lib/voice-video/api-v1'
import { check, sendError } from '@/lib/voice-video/server'
import { landingUrl } from '@/lib/voice-video/video/jobs'
import { recordVisible } from '@/lib/governance/scope'

/** GET /api/v1/ai-videos/{id} — status (queued → rendering → ready → sent), views, landing link. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res, 'video')
  if (!ctx) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const v = check(await ctx.db.from('ai_videos').select('*').eq('id', id).eq('user_id', ctx.userId).maybeSingle()) as Record<string, any> | null
    if (!v || !(await recordVisible(ctx.records, 'video', id))) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({ video: videoOut(v, landingUrl(v.view_token)) })
  } catch (e) { return sendError(res, e) }
}
