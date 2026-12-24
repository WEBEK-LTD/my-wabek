import type { NextApiRequest, NextApiResponse } from 'next'
import { v1JourneysAuth } from '@/lib/journeys/api-v1'
import { check, sendError } from '@/lib/journeys/server'
import { publicBaseUrl } from '@/lib/growth/urls'
import { publicPath } from '@/lib/journeys/landing'

/** GET /api/v1/landing-pages — landing and link-in-bio pages with their public URL and views / clicks / leads. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await v1JourneysAuth(req, res, 'landing', '/api/v1/landing-pages')
  if (!ctx) return
  try {
    const rows = check(await ctx.db.from('landing_pages').select('id, kind, published_kind, slug, title, status, language, views, clicks, leads, published_at, updated_at')
      .eq('user_id', ctx.userId).order('updated_at', { ascending: false }).limit(200)) as Array<Record<string, unknown>>
    const base = publicBaseUrl()
    return res.status(200).json({
      pages: rows.map(({ published_kind, ...r }) => ({ ...r, url: `${base}${publicPath(String(published_kind || r.kind), String(r.slug))}`, published: r.status === 'published' })),
    })
  } catch (e) { return sendError(res, e) }
}
