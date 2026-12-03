import type { NextApiRequest, NextApiResponse } from 'next'
import { loadSeoConfig } from '@/lib/seo/server'
import { sitemapEntries, sitemapXml } from '@/lib/seo/sitemap'

/** GET /sitemap.xml (rewritten here in next.config.js). Works with the defaults when the database is unreachable. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    return res.status(405).end()
  }
  const config = await loadSeoConfig()
  res.setHeader('Content-Type', 'application/xml; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400')
  res.setHeader('X-Robots-Tag', 'noindex')
  return res.status(200).send(sitemapXml(sitemapEntries(config)))
}
