import type { NextApiRequest, NextApiResponse } from 'next'
import { rateLimitAsync, getClientIp } from '@/lib/middleware'
import { recordPageEvent } from '@/lib/journeys/landing'

const limit = rateLimitAsync({ maxRequests: 120, windowMs: 60_000 })
const s = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')

/** POST /api/public/landing/:kind/:slug/event { event: 'view' | 'click', block_id?, target?, referrer?, utm? } — public, no auth. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  if (!(await limit(req, res))) return
  const kind = req.query.kind === 'bio' ? 'bio' : req.query.kind === 'p' ? 'landing' : null
  const b = (typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body) } catch { return {} } })() : req.body || {}) as Record<string, unknown>
  if (!kind || (b.event !== 'view' && b.event !== 'click')) return res.status(400).json({ error: 'Bad request' })
  const utmRaw = (b.utm && typeof b.utm === 'object' ? b.utm : {}) as Record<string, unknown>
  const utm: Record<string, string> = {}
  for (const k of ['source', 'medium', 'campaign', 'content', 'term']) if (utmRaw[k]) utm[k] = s(utmRaw[k], 100)
  try {
    await recordPageEvent({
      kind, slug: String(req.query.slug || ''), event: b.event, blockId: s(b.block_id, 40) || undefined, target: s(b.target, 60) || undefined,
      ip: getClientIp(req), ua: String(req.headers['user-agent'] || ''), referrer: s(b.referrer, 500) || undefined, utm,
    })
  } catch (e) {
    console.error('[landing] event failed:', (e as Error)?.message)
  }
  return res.status(204).end()
}
