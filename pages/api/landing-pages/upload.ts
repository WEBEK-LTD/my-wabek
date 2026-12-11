import { randomUUID } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError } from '@/lib/journeys/server'
import { parseImagePayload, LANDING_IMAGE_MAX_BYTES, LANDING_IMAGE_TYPES } from '@/lib/journeys/landing-image'
import { hitRateLimit } from '@/lib/middleware'

// 2 MB image → ~2.7 MB base64 in JSON.
export const config = { api: { bodyParser: { sizeLimit: '3mb' } } }

// Public bucket, like the other assets shown on public pages (brand-assets):
// landing pages are public, so their images must load without a session.
// Paths are `${ownerId}/${uuid}.${ext}`: unguessable, extension from the bytes.
const BUCKET = 'landing-assets'
let bucketReady = false

/**
 * POST /api/landing-pages/upload { image: data URL | base64 } → 201 { url }
 * An image for a landing block (hero, image, profile avatar, share image).
 * PNG / JPEG / WebP / GIF up to 2 MB (sniffed from the bytes; SVG refused).
 * Plan allow_landing_pages + the member's edit access (requireJourneys).
 * 60 uploads / hour per account.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireJourneys(req, res, 'landing', { write: true })
  if (!ctx) return
  const p = parseImagePayload(req.body)
  if (!p.ok) return res.status(p.status).json({ error: p.error, code: p.code })
  if (!(await hitRateLimit(`landing-upload:${ctx.userId}`, 60, 3600))) return res.status(429).json({ error: 'Too many uploads, try again later', code: 'rate_limited' })
  try {
    const db = ctx.db
    if (!bucketReady) {
      const { data } = await db.storage.getBucket(BUCKET)
      if (!data) await db.storage.createBucket(BUCKET, { public: true, fileSizeLimit: LANDING_IMAGE_MAX_BYTES, allowedMimeTypes: [...LANDING_IMAGE_TYPES] })
      bucketReady = true
    }
    const path = `${ctx.userId}/${randomUUID()}.${p.ext}`
    const { error } = await db.storage.from(BUCKET).upload(path, p.bytes, { contentType: p.mime, upsert: false, cacheControl: '31536000' })
    if (error) {
      console.error('[landing] image upload failed:', error.message)
      return res.status(502).json({ error: 'Could not store the image, try again', code: 'storage_failed' })
    }
    return res.status(201).json({ url: db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl })
  } catch (e) { return sendError(res, e) }
}
