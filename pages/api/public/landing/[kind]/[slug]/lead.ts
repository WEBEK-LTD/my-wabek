import type { NextApiRequest, NextApiResponse } from 'next'
import { rateLimitAsync, getClientIp } from '@/lib/middleware'
import { submitLead } from '@/lib/journeys/landing'
import { HttpError } from '@/lib/journeys/server'

const limit = rateLimitAsync({ maxRequests: 8, windowMs: 60_000 })
const s = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')

/**
 * POST /api/public/landing/:kind/:slug/lead { block_id, values: { phone, name, … }, website (honeypot), referrer?, utm? }
 * Public: creates / updates the contact (source "form"), optional deal, journey trigger.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  if (!(await limit(req, res))) return
  const kind = req.query.kind === 'bio' ? 'bio' : req.query.kind === 'p' ? 'landing' : null
  const b = (req.body || {}) as Record<string, unknown>
  if (!kind) return res.status(404).json({ error: 'Not found' })
  // Bots fill the hidden field: answer like a success, store nothing.
  if (typeof b.website === 'string' && b.website.trim()) return res.status(200).json({ ok: true })
  const utmRaw = (b.utm && typeof b.utm === 'object' ? b.utm : {}) as Record<string, unknown>
  const utm: Record<string, string> = {}
  for (const k of ['source', 'medium', 'campaign', 'content', 'term']) if (utmRaw[k]) utm[k] = s(utmRaw[k], 100)
  try {
    const r = await submitLead({
      kind, slug: String(req.query.slug || ''), blockId: s(b.block_id, 40), values: (b.values && typeof b.values === 'object' ? b.values : {}) as Record<string, unknown>,
      ip: getClientIp(req), ua: String(req.headers['user-agent'] || ''), referrer: s(b.referrer, 500) || undefined, utm,
    })
    return res.status(200).json({ ok: true, message: r.message })
  } catch (e) {
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, code: e.code, ...(e.extra || {}) })
    console.error('[landing] lead failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Something went wrong' })
  }
}
