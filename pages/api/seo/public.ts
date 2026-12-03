import type { NextApiRequest, NextApiResponse } from 'next'
import { loadSeo } from '@/lib/seo/server'

/**
 * GET /api/seo/public — the normalised, non-secret SEO settings used by
 * public pages that are not server-rendered with them (docs, 404, auth):
 * verification tags, analytics IDs, defaults, organisation details.
 *
 * Read-only and unauthenticated: built by normalizeSeoConfig from an
 * allow-list (never SMTP, VAPID private key or any other admin setting).
 * The legacy `seo` / `brand` / `webmaster` / `push` shape is kept for older clients.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { config, raw } = await loadSeo()
  const push = (raw.push_settings && typeof raw.push_settings === 'object' ? raw.push_settings : {}) as Record<string, unknown>

  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600')
  return res.status(200).json({
    config,
    seo: {
      site_title: config.defaults.en.title,
      title_template: config.titleTemplate,
      site_description: config.defaults.en.description,
      canonical: config.siteUrl,
      og_image: config.ogImage,
      twitter_handle: config.twitterHandle,
      ga_id: config.analytics.ga4,
      index_site: config.indexSite,
      ...config.schemas,
    },
    brand: { app_name: config.siteName, logo_url: config.logo, favicon_url: config.favicon },
    webmaster: {
      google_site_verification: config.verification.google,
      bing_site_verification: config.verification.bing,
      pinterest_verification: config.verification.pinterest,
      yandex_verification: config.verification.yandex,
      baidu_verification: config.verification.baidu,
    },
    push: { vapid_public: typeof push.vapid_public === 'string' ? push.vapid_public.slice(0, 200) : '' },
  })
}
