import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { parseTemplateInput } from '@/lib/voice-video/video/input'
import { templateSeconds, type TemplateRow } from '@/lib/voice-video/video/jobs'

/**
 * GET  /api/ai-videos/templates?archived=1
 * POST /api/ai-videos/templates   { kind: overlay|avatar, provider, name, … }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, 'video')
  if (!ctx) return
  const { db, userId, actorId } = ctx
  try {
    if (req.method === 'GET') {
      let q = db.from('ai_video_templates').select('*').eq('user_id', userId).order('created_at', { ascending: false })
      if (req.query.archived !== '1') q = q.eq('is_archived', false)
      const rows = (check(await q) || []) as TemplateRow[]
      const ids = rows.map(r => r.id)
      const { data: vids } = ids.length ? await db.from('ai_videos').select('template_id, status, views').in('template_id', ids).limit(50000) : { data: [] }
      const stats = new Map<string, { videos: number; sent: number; viewed: number }>()
      for (const v of (vids || []) as { template_id: string; status: string; views: number }[]) {
        const s = stats.get(v.template_id) || { videos: 0, sent: 0, viewed: 0 }
        s.videos++; if (v.status === 'sent') s.sent++; if (v.views > 0) s.viewed++
        stats.set(v.template_id, s)
      }
      return res.status(200).json({ templates: rows.map(t => ({ ...t, seconds: templateSeconds(t), stats: stats.get(t.id) || { videos: 0, sent: 0, viewed: 0 } })) })
    }
    if (req.method === 'POST') {
      const p = parseTemplateInput((req.body || {}) as Record<string, unknown>, { partial: false })
      if (!p.ok) return res.status(400).json({ error: 'Invalid value', code: 'invalid_field', field: p.field })
      const row = check(await db.from('ai_video_templates').insert({ ...p.values, user_id: userId, created_by: actorId }).select('*').single()) as TemplateRow
      return res.status(201).json({ template: row })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
