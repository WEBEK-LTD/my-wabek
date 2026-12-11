// POST /api/field/cards/photo { data: "data:image/jpeg;base64,..." } → { url } — a public profile photo for a card.
import type { NextApiRequest, NextApiResponse } from 'next'
import { parseDataUrl, uploadMediaBuffer, contentMatchesMime } from '@/lib/media-storage'
import { rateLimitByKey } from '@/lib/middleware'
import { body, requireField, sendError } from '@/lib/field-team/server'

export const config = { api: { bodyParser: { sizeLimit: '4mb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'cards')
  if (!ctx) return
  try {
    if (!(await rateLimitByKey(res, `field:card-photo:${ctx.ownerId}`, { maxRequests: 30, windowMs: 3600_000 }))) return
    const parsed = parseDataUrl(body(req).data)
    if (!parsed || !['image/jpeg', 'image/png', 'image/webp'].includes(parsed.mimeType) || parsed.buffer.length > 2 * 1024 * 1024 || !contentMatchesMime(parsed.buffer, parsed.mimeType)) {
      return res.status(400).json({ error: 'Use a JPEG, PNG or WebP image up to 2 MB', code: 'invalid_photo', field: 'photo' })
    }
    const up = await uploadMediaBuffer(parsed.buffer, { userId: ctx.ownerId, mimeType: parsed.mimeType, strict: true })
    if (!up) return res.status(502).json({ error: 'Upload failed. Please try again.', code: 'upload_failed' })
    return res.status(201).json({ url: up.url })
  } catch (e) {
    return sendError(res, e, 'field/cards/photo')
  }
}
