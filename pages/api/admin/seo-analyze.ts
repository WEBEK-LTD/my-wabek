import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { queryLang, urlQueryLang } from '@/lib/seo/config'
import { analyzeHtml, failedResult } from '@/lib/seo/audit'
import { fetchPage, fetchRobots, requestOrigin } from '@/lib/seo/fetch-page'
import { loadSeoConfig } from '@/lib/seo/server'

/**
 * POST /api/admin/seo-analyze — audit of one page (fetched server-side).
 * Body: { url } (absolute public URL), or { path, lang?, base?: 'site' | 'current' }.
 * Same checks as /api/admin/seo-audit (lib/seo/audit.ts); issues are codes.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const { url: rawUrl, path, lang, base } = req.body || {}
  let url = ''
  let expectLang: string | null = null
  if (typeof path === 'string' && /^\/[A-Za-z0-9\-._~/%]*$/.test(path)) {
    const config = await loadSeoConfig()
    const origin = base === 'current' ? requestOrigin(req) : config.siteUrl
    const l = queryLang(lang)
    url = origin + (path === '/' ? '/' : path) + (l && l !== 'ar' ? `?lang=${l}` : '')
    expectLang = l || 'ar'
  } else if (typeof rawUrl === 'string' && /^https?:\/\//i.test(rawUrl)) {
    url = rawUrl
    expectLang = urlQueryLang(rawUrl) || null
  }
  if (!url) return res.status(400).json({ error: 'URL required' })

  try {
    const page = await fetchPage(url)
    if (page.status < 200 || page.status >= 300) return res.status(200).json({ ...failedResult(url, page.status), ms: page.ms })
    const robotsTxt = await fetchRobots(new URL(page.finalUrl).origin)
    return res.status(200).json(analyzeHtml({
      url, expectLang, status: page.status, finalUrl: page.finalUrl, redirects: page.redirects, ms: page.ms,
      html: page.html, headers: page.headers, robotsTxt,
    }))
  } catch (err) {
    console.error('[seo-analyze] fetch failed:', (err as Error)?.message)
    return res.status(200).json(failedResult(url))
  }
}
