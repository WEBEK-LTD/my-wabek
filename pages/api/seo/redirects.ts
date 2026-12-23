import type { NextApiRequest, NextApiResponse } from 'next'
import { loadSeo } from '@/lib/seo/server'
import { settingsObject } from '@/lib/seo/settings-repair'

/**
 * GET /api/seo/redirects — active redirect rules and canonical-host settings
 * for middleware.ts. Public and read-only (no secrets), cached briefly.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const { config, redirects, raw } = await loadSeo()
  const seo = settingsObject(raw.seo_settings)
  let canonicalHost = ''
  try { canonicalHost = new URL(config.siteUrl).host } catch { /* none */ }
  res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=300')
  return res.status(200).json({
    redirects: redirects.filter(r => r.active),
    canonicalHost,
    // On by default (as in the admin form); only the configured domain's www / http variants are redirected.
    redirectWww: seo.redirect_www !== false,
    forceHttps: seo.force_https !== false,
    noindex: !config.indexSite,
  })
}
