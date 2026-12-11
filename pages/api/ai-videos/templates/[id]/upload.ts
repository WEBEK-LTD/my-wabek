import type { NextApiRequest, NextApiResponse } from 'next'
import { randomBytes } from 'crypto'
import { check, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { signedUploadUrl, videoSize, removeVideos, MAX_BASE_VIDEO_BYTES } from '@/lib/voice-video/video/storage'
import type { TemplateRow } from '@/lib/voice-video/video/jobs'

/**
 * Base video of an overlay template — uploaded by the browser straight to
 * private storage (too large for a function body):
 *   POST { action: 'start', size, type }      → { upload_url, path }
 *   (browser PUTs the file to upload_url)
 *   POST { action: 'finish', path, seconds }  → template with base_video_path
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireVoiceVideo(req, res, 'video', { write: true })
  if (!ctx) return
  const { db, userId } = ctx
  const b = (req.body || {}) as Record<string, unknown>
  try {
    const t = check(await db.from('ai_video_templates').select('*').eq('id', String(req.query.id || '')).eq('user_id', userId).maybeSingle()) as TemplateRow | null
    if (!t) return res.status(404).json({ error: 'Not found' })
    if (t.kind !== 'overlay') return res.status(400).json({ error: 'Only overlay templates have a base video', code: 'not_overlay' })
    if (b.action === 'start') {
      const size = Number(b.size)
      if (!Number.isFinite(size) || size <= 0 || size > MAX_BASE_VIDEO_BYTES) return res.status(400).json({ error: 'The video must be an MP4 up to 100 MB', code: 'file_too_large', max: MAX_BASE_VIDEO_BYTES })
      if (b.type !== 'video/mp4') return res.status(400).json({ error: 'Upload an MP4 video', code: 'bad_type' })
      const path = `${userId}/base/${t.id.slice(0, 8)}-${randomBytes(6).toString('hex')}.mp4`
      const up = await signedUploadUrl(path)
      if (!up) return res.status(503).json({ error: 'Storage is not available', code: 'storage_unavailable' })
      return res.status(200).json({ upload_url: up.url, path })
    }
    if (b.action === 'finish') {
      const path = String(b.path || '')
      if (!path.startsWith(`${userId}/base/${t.id.slice(0, 8)}-`)) return res.status(400).json({ error: 'Invalid path', code: 'invalid_field', field: 'path' })
      const size = await videoSize(path)
      if (!size) return res.status(400).json({ error: 'The upload did not finish', code: 'upload_missing' })
      if (size > MAX_BASE_VIDEO_BYTES) { await removeVideos([path]); return res.status(400).json({ error: 'The video must be an MP4 up to 100 MB', code: 'file_too_large' }) }
      const seconds = Number(b.seconds)
      const old = t.base_video_path
      const row = check(await db.from('ai_video_templates').update({
        base_video_path: path, base_video_bytes: size, base_video_seconds: Number.isFinite(seconds) && seconds > 0 && seconds < 3600 ? Math.round(seconds * 100) / 100 : null,
        updated_at: new Date().toISOString(),
      }).eq('id', t.id).select('*').single()) as TemplateRow
      if (old && old !== path) {
        const { count } = await db.from('ai_videos').select('id', { count: 'exact', head: true }).eq('template_id', t.id).in('status', ['queued', 'rendering'])
        if (!count) await removeVideos([old]).catch(() => {})
      }
      return res.status(200).json({ template: row })
    }
    return res.status(400).json({ error: 'Unknown action' })
  } catch (e) { return sendError(res, e) }
}
