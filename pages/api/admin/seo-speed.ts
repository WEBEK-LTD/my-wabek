import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { requestOrigin } from '@/lib/seo/fetch-page'
import { loadSeoConfig } from '@/lib/seo/server'
import { pagespeedError, pagespeedUrl, readPagespeed, type SpeedError } from '@/lib/seo/pagespeed'

// Google measures for 10 to 30 seconds.
export const config = { maxDuration: 26 }

/**
 * POST { path, strategy?, base? } — PageSpeed scores of one page (admin only),
 * asked with the server's key: without a key every browser shares one small
 * free limit. A failed measurement answers 200 with `{ error, reason, message }`.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const { path, base } = req.body || {}
  const strategy = req.body?.strategy === 'desktop' ? 'desktop' : 'mobile'
  if (typeof path !== 'string' || !/^\/[A-Za-z0-9\-._~/%]*$/.test(path)) return res.status(400).json({ error: 'Invalid URL' })
  const origin = base === 'current' ? requestOrigin(req) : (await loadSeoConfig()).siteUrl
  if (!origin) return res.status(400).json({ error: 'Invalid URL' })
  try {
    const r = await fetch(pagespeedUrl(origin + path, strategy, process.env.GOOGLE_PAGESPEED_API_KEY || ''), { signal: AbortSignal.timeout(24000) })
    const body = await r.json().catch(() => null)
    const result = r.ok ? readPagespeed(body, strategy) : null
    return res.status(200).json(result || pagespeedError(r.status, body))
  } catch (e) {
    const slow = (e as Error).name === 'TimeoutError'
    if (!slow) console.error('[seo-speed] failed:', (e as Error).message)
    return res.status(200).json({ error: true, reason: slow ? 'slow' : 'other', message: '' } satisfies SpeedError)
  }
}
