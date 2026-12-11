// Private storage for personalised videos: bucket ai-videos (migration 312),
// objects "<ownerId>/<area>/<name>.mp4", served through short-lived signed URLs.
import { supabaseAdmin } from '@/lib/supabase'

export const VIDEO_BUCKET = 'ai-videos'
export const MAX_BASE_VIDEO_BYTES = 100 * 1024 * 1024
export const MAX_WHATSAPP_VIDEO_BYTES = 16 * 1024 * 1024
let ensured = false

export async function ensureVideoBucket(): Promise<void> {
  if (ensured) return
  try {
    const db = supabaseAdmin()
    const { data } = await db.storage.getBucket(VIDEO_BUCKET)
    if (!data) await db.storage.createBucket(VIDEO_BUCKET, { public: false, fileSizeLimit: '100MB' })
    ensured = true
  } catch (e) { console.error('[ai-videos] ensure bucket failed:', (e as Error)?.message) }
}

export const isSafeVideoPath = (p: string) => /^[0-9a-f-]{36}\/(base|out)\/[A-Za-z0-9_-]{1,80}\.mp4$/i.test(p)

export async function signedVideoUrl(path: string, seconds = 3600): Promise<string | null> {
  if (!isSafeVideoPath(path)) return null
  const { data } = await supabaseAdmin().storage.from(VIDEO_BUCKET).createSignedUrl(path, Math.max(60, Math.min(seconds, 7 * 86400)))
  return data?.signedUrl || null
}

/** One-time upload URL (browser → storage directly, or the render service → storage). verify: token expiry (2 h). */
export async function signedUploadUrl(path: string): Promise<{ url: string; token: string } | null> {
  if (!isSafeVideoPath(path)) return null
  await ensureVideoBucket()
  const { data, error } = await supabaseAdmin().storage.from(VIDEO_BUCKET).createSignedUploadUrl(path, { upsert: true })
  if (error || !data) { console.error('[ai-videos] signed upload failed:', error?.message); return null }
  return { url: data.signedUrl, token: data.token }
}

export async function uploadVideo(path: string, buf: Buffer): Promise<boolean> {
  if (!isSafeVideoPath(path)) return false
  await ensureVideoBucket()
  const { error } = await supabaseAdmin().storage.from(VIDEO_BUCKET).upload(path, buf, { contentType: 'video/mp4', upsert: true })
  if (error) console.error('[ai-videos] upload failed:', error.message)
  return !error
}

/** Size of a stored object (null when missing). */
export async function videoSize(path: string): Promise<number | null> {
  if (!isSafeVideoPath(path)) return null
  const dir = path.slice(0, path.lastIndexOf('/'))
  const name = path.slice(path.lastIndexOf('/') + 1)
  const { data } = await supabaseAdmin().storage.from(VIDEO_BUCKET).list(dir, { search: name, limit: 1 })
  const f = (data || []).find(o => o.name === name) as { metadata?: { size?: number } } | undefined
  return f ? Number(f.metadata?.size ?? 0) : null
}

export async function removeVideos(paths: string[]): Promise<void> {
  const ok = paths.filter(isSafeVideoPath)
  if (!ok.length) return
  await supabaseAdmin().storage.from(VIDEO_BUCKET).remove(ok)
}
