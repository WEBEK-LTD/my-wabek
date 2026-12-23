import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, reserveUsage, capsOf, loadSettings, sendError } from '@/lib/voice-video/server'
import { signedVideoUrl } from '@/lib/voice-video/video/storage'
import { landingUrl, sendVideo, type VideoRow } from '@/lib/voice-video/video/jobs'
import { monthKey } from '@/lib/voice-video/plan'
import { recordVisible } from '@/lib/governance/scope'

/**
 * GET  /api/ai-videos/videos/{id}   (+ signed playback URL, landing link, recent events)
 * POST /api/ai-videos/videos/{id}   { action: 'send' }   send / resend on WhatsApp now
 *                                   { action: 'retry' }  render a failed video again (uses quota again)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, 'video')
  if (!ctx) return
  const { db, userId, access } = ctx
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const v = check(await db.from('ai_videos').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as VideoRow | null
    if (!v || !(await recordVisible(ctx.records, 'video', id))) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'GET') {
      const { data: events } = await db.from('ai_video_events').select('kind, created_at').eq('video_id', id).order('created_at', { ascending: false }).limit(50)
      return res.status(200).json({ video: { ...v, url: v.storage_path ? await signedVideoUrl(v.storage_path, 3600) : null, landing_url: landingUrl(v.view_token) }, events: events || [] })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const action = String((req.body || {}).action || '')
    if (action === 'send') {
      if (!['ready', 'sent'].includes(v.status)) return res.status(409).json({ error: 'The video is not ready yet', code: 'not_ready' })
      if (v.status === 'sent') await db.from('ai_videos').update({ status: 'ready' }).eq('id', id)
      const r = await sendVideo(db, { ...v, status: 'ready' })
      return r.ok ? res.status(200).json({ ok: true }) : res.status(502).json({ error: 'The WhatsApp message could not be sent', code: 'send_failed', detail: r.error })
    }
    if (action === 'retry') {
      if (v.status !== 'failed') return res.status(409).json({ error: 'Only failed videos can be retried', code: 'not_failed' })
      const camp = v.campaign_id ? check(await db.from('ai_video_campaigns').select('status, send_when_ready').eq('id', v.campaign_id).maybeSingle()) as { status: string; send_when_ready: boolean } | null : null
      if (camp?.status === 'cancelled') return res.status(409).json({ error: 'The campaign of this video was cancelled', code: 'campaign_cancelled' })
      const settings = await loadSettings(db, userId)
      const month = monthKey()
      const granted = await reserveUsage(db, userId, 'videos', 1, capsOf(access, settings).videos, { month })
      if (granted < 1) return res.status(403).json({ error: 'This month’s video quota is used up', code: 'quota_reached' })
      check(await db.from('ai_videos').update({ status: 'queued', attempts: 0, error: null, provider_job_id: null, next_poll_at: null, usage_month: month, updated_at: new Date().toISOString(), ...(camp ? { send_requested: camp.send_when_ready && !!v.phone } : {}) }).eq('id', id))
      // A finished campaign runs again until this video is done (after the video: the roll-up must see it waiting).
      if (camp?.status === 'completed') check(await db.from('ai_video_campaigns').update({ status: 'generating', completed_at: null, updated_at: new Date().toISOString() }).eq('id', v.campaign_id).eq('status', 'completed'))
      return res.status(200).json({ ok: true })
    }
    return res.status(400).json({ error: 'Unknown action' })
  } catch (e) { return sendError(res, e) }
}
