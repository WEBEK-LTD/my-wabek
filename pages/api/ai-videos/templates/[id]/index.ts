import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { parseTemplateInput } from '@/lib/voice-video/video/input'
import { signedVideoUrl, removeVideos } from '@/lib/voice-video/video/storage'
import { templateSeconds, type TemplateRow } from '@/lib/voice-video/video/jobs'

/**
 * GET    /api/ai-videos/templates/{id}   (+ a signed preview URL of the base video)
 * PUT    /api/ai-videos/templates/{id}
 * DELETE /api/ai-videos/templates/{id}   archived when videos were made from it, else deleted
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, 'video')
  if (!ctx) return
  const { db, userId } = ctx
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const t = check(await db.from('ai_video_templates').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as TemplateRow | null
    if (!t) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'GET') {
      return res.status(200).json({ template: { ...t, seconds: templateSeconds(t) }, base_video_url: t.base_video_path ? await signedVideoUrl(t.base_video_path, 3600) : null })
    }
    if (req.method === 'PUT') {
      const p = parseTemplateInput({ ...(req.body || {}), provider: t.provider } as Record<string, unknown>, { partial: true, kind: t.kind })
      if (!p.ok) return res.status(400).json({ error: 'Invalid value', code: 'invalid_field', field: p.field })
      const row = check(await db.from('ai_video_templates').update({ ...p.values, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).select('*').single()) as TemplateRow
      return res.status(200).json({ template: { ...row, seconds: templateSeconds(row) } })
    }
    if (req.method === 'DELETE') {
      const { count } = await db.from('ai_videos').select('id', { count: 'exact', head: true }).eq('template_id', id)
      if ((count || 0) > 0) {
        check(await db.from('ai_video_templates').update({ is_archived: true, updated_at: new Date().toISOString() }).eq('id', id))
        return res.status(200).json({ ok: true, archived: true })
      }
      check(await db.from('ai_video_templates').delete().eq('id', id).eq('user_id', userId))
      if (t.base_video_path) await removeVideos([t.base_video_path]).catch(() => {})
      return res.status(200).json({ ok: true, archived: false })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
