import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, reserveUsage, sendError } from '@/lib/voice-video/server'
import { campaignCounts } from '@/lib/voice-video/video/stats'
import { AUDIENCE_NOT_OPEN, audienceInAccess } from '@/lib/governance/scope'

/**
 * GET   /api/ai-videos/campaigns/{id}
 * PATCH /api/ai-videos/campaigns/{id}   { action: 'pause' | 'resume' | 'cancel' | 'send_all' }
 *   cancel: videos not yet sent are cancelled and their quota released
 *   send_all: send every ready, unsent video now
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, 'video')
  if (!ctx) return
  const { db, userId } = ctx
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const c = check(await db.from('ai_video_campaigns').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as any
    if (!c) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'GET') {
      const counts = (await campaignCounts(db, [id])).get(id) || { total: 0 }
      const { data: tpl } = c.template_id ? await db.from('ai_video_templates').select('id, name, kind, provider').eq('id', c.template_id).maybeSingle() : { data: null }
      return res.status(200).json({ campaign: { ...c, counts, template: tpl } })
    }
    if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
    const action = String((req.body || {}).action || '')
    const now = new Date().toISOString()
    if ((action === 'resume' || action === 'send_all') && !audienceInAccess(ctx.records, c.audience?.limit)) return res.status(403).json(AUDIENCE_NOT_OPEN)
    if (action === 'pause' && c.status === 'generating') check(await db.from('ai_video_campaigns').update({ status: 'paused', updated_at: now }).eq('id', id))
    else if (action === 'resume' && c.status === 'paused') check(await db.from('ai_video_campaigns').update({ status: 'generating', updated_at: now }).eq('id', id))
    else if (action === 'send_all') {
      check(await db.from('ai_videos').update({ send_requested: true, updated_at: now }).eq('campaign_id', id).eq('status', 'ready').not('phone', 'is', null))
      if (c.status === 'completed') check(await db.from('ai_video_campaigns').update({ status: 'generating', completed_at: null, updated_at: now }).eq('id', id))
    } else if (action === 'cancel' && c.status !== 'cancelled') {
      // Queued videos were never sent to a provider: their quota is released. Rendering ones were already billed by the provider.
      const { data: open } = await db.from('ai_videos').select('id, usage_month').eq('campaign_id', id).eq('status', 'queued').limit(10000)
      check(await db.from('ai_videos').update({ status: 'cancelled', send_requested: false, next_poll_at: null, updated_at: now }).eq('campaign_id', id).in('status', ['queued', 'rendering']))
      check(await db.from('ai_videos').update({ send_requested: false, updated_at: now }).eq('campaign_id', id).eq('status', 'ready'))
      const byMonth = new Map<string, number>()
      for (const v of (open || []) as { usage_month: string | null }[]) if (v.usage_month) byMonth.set(v.usage_month, (byMonth.get(v.usage_month) || 0) + 1)
      for (const [month, n] of Array.from(byMonth.entries())) await reserveUsage(db, userId, 'videos', -n, -1, { month })
      check(await db.from('ai_video_campaigns').update({ status: 'cancelled', completed_at: now, updated_at: now }).eq('id', id))
    } else return res.status(409).json({ error: 'Not possible now', code: 'invalid_action' })
    return res.status(200).json({ ok: true })
  } catch (e) { return sendError(res, e) }
}
