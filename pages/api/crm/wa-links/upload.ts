import { randomUUID } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { hitRateLimit } from '@/lib/middleware'
import { parseImagePayload, LANDING_IMAGE_MAX_BYTES, LANDING_IMAGE_TYPES } from '@/lib/journeys/landing-image'
import { SHARE_IMAGE_MAX_BYTES, SHARE_IMAGE_TYPES, imageSize } from '@/lib/crm-qw/share-card'
import { dbError, qwPlan, requireQwAccess, upgradeError } from '@/lib/crm-qw/server'

// ~600 KB image → ~800 KB base64 in JSON (the client resizes before sending).
export const config = { api: { bodyParser: { sizeLimit: '1mb' } } }

// Same public bucket as landing page images: link previews are fetched by
// WhatsApp / Facebook / Telegram servers without a session.
// Paths are `wa-links/${ownerId}/${uuid}.${ext}`: unguessable, type from the bytes.
const BUCKET = 'landing-assets'
let bucketReady = false

/**
 * POST /api/crm/wa-links/upload { image: data URL | base64 } → 201 { url, width, height }
 * The share-card image of a tracked WhatsApp link. JPEG / PNG / WebP up to
 * 600 KB (sniffed from the bytes). Plan allow_wa_links + edit access to Ads.
 * 60 uploads / hour per account.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const user = await requireQwAccess(req, res, 'ads', 'edit')
  if (!user) return
  try {
    const plan = await qwPlan(user.userId)
    if (!plan.features.allow_wa_links) return res.status(403).json(upgradeError('allow_wa_links'))
    const p = parseImagePayload(req.body)
    if (!p.ok) return res.status(p.status).json({ error: p.error, code: p.code })
    if (!(SHARE_IMAGE_TYPES as readonly string[]).includes(p.mime)) return res.status(400).json({ error: 'Only JPG, PNG or WebP images are allowed', code: 'unsupported_type' })
    if (p.bytes.length > SHARE_IMAGE_MAX_BYTES) return res.status(413).json({ error: 'Share images must be 600 KB or smaller', code: 'too_large' })
    if (!(await hitRateLimit(`wa-link-upload:${user.userId}`, 60, 3600))) return res.status(429).json({ error: 'Too many uploads, try again later', code: 'rate_limited' })
    const db = supabaseAdmin()
    if (!bucketReady) {
      const { data } = await db.storage.getBucket(BUCKET)
      if (!data) await db.storage.createBucket(BUCKET, { public: true, fileSizeLimit: LANDING_IMAGE_MAX_BYTES, allowedMimeTypes: [...LANDING_IMAGE_TYPES] })
      bucketReady = true
    }
    const path = `wa-links/${user.userId}/${randomUUID()}.${p.ext}`
    const { error } = await db.storage.from(BUCKET).upload(path, p.bytes, { contentType: p.mime, upsert: false, cacheControl: '31536000' })
    if (error) {
      console.error('[wa-links] share image upload failed:', error.message)
      return res.status(502).json({ error: 'Could not store the image, try again', code: 'storage_failed' })
    }
    const size = imageSize(p.bytes)
    return res.status(201).json({ url: db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, width: size?.width ?? null, height: size?.height ?? null })
  } catch (e) {
    return dbError(res, e, 'wa link upload')
  }
}
