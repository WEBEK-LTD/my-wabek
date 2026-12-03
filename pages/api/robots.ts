import type { NextApiRequest, NextApiResponse } from 'next'
import { loadSeo } from '@/lib/seo/server'
import { robotsBody } from '@/lib/seo/config'

/** GET /robots.txt (rewritten here in next.config.js). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    return res.status(405).end()
  }
  const { config, raw } = await loadSeo()
  const obj = (v: unknown) => (v && typeof v === 'object' ? v as Record<string, unknown> : {})
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400')
  return res.status(200).send(robotsBody(obj(raw.seo_settings).robots_txt, obj(raw.webmaster_settings).robots_txt, config.siteUrl))
}
