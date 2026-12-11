import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError } from '@/lib/journeys/server'
import { createPage, listPages, pageSources } from '@/lib/journeys/landing'
import { publicBaseUrl } from '@/lib/growth/urls'

/**
 * GET  /api/landing-pages            pages with counters (+ ?sources=1: products, own reviews, numbers, booking page, pipelines)
 * POST /api/landing-pages            { title, template?, kind?, slug?, language? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireJourneys(req, res, 'landing', { write: req.method === 'POST' })
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      const out: Record<string, unknown> = { pages: await listPages(ctx.db, ctx.userId), base_url: publicBaseUrl(), access: { max: ctx.access.maxLandingPages } }
      if (req.query.sources) out.sources = await pageSources(ctx.db, ctx.userId)
      return res.status(200).json(out)
    }
    if (req.method === 'POST') return res.status(201).json({ page: await createPage(ctx.db, ctx.userId, ctx.actorId, ctx.access, (req.body || {}) as Record<string, unknown>) })
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
