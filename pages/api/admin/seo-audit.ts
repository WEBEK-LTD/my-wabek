import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { queryLang } from '@/lib/seo/config'
import { loadSeoConfig } from '@/lib/seo/server'
import { auditPage, fetchRobots, pool, requestOrigin, type AuditTarget } from '@/lib/seo/fetch-page'

/**
 * POST /api/admin/seo-audit — fetches the rendered HTML of public pages
 * server-side and checks them (title/description length, H1, canonical,
 * hreflang, Open Graph, JSON-LD, image alt text, noindex, robots.txt…).
 *
 * Body: { targets: [{ path, lang }], base?: 'site' | 'current' }
 *   base 'site' (default): the configured site URL; 'current': this deployment.
 */
// Small batches: the admin UI sends several requests (serverless functions have short time limits).
const MAX_TARGETS = 12

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const body = req.body || {}
  const raw = Array.isArray(body.targets) ? body.targets : []
  const targets: AuditTarget[] = []
  for (const t of raw) {
    const path = typeof t?.path === 'string' ? t.path.split(/[?#]/)[0] : ''
    if (!/^\/[A-Za-z0-9\-._~/%]*$/.test(path) || path.length > 300) continue
    targets.push({ path, lang: queryLang(t.lang) })
    if (targets.length >= MAX_TARGETS) break
  }
  if (!targets.length) return res.status(400).json({ error: 'targets required' })

  const config = await loadSeoConfig()
  const origin = body.base === 'current' ? requestOrigin(req) : config.siteUrl
  if (!origin) return res.status(400).json({ error: 'Invalid URL' })

  const robotsTxt = await fetchRobots(origin)
  const results = await pool(targets, 4, t => auditPage(origin, t, robotsTxt))
  return res.status(200).json({ base: origin, robots: robotsTxt !== null, checkedAt: new Date().toISOString(), results })
}
