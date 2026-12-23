/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { keywordFilters, keywordList } from '@/lib/seo/gsc-keywords'

const GSC_KEY = 'gsc_oauth'
const API = 'https://www.googleapis.com/webmasters/v3'

/** Valid access token (refreshed when it expires within 5 minutes); tokens never leave the server. */
async function getAccessToken(db: ReturnType<typeof supabaseAdmin>): Promise<string | null> {
  const { data } = await db.from('system_settings').select('value').eq('key', GSC_KEY).maybeSingle()
  const oauth = data?.value as any
  if (!oauth?.access_token) return null
  if (!oauth.expires_at || Date.now() < oauth.expires_at - 300000) return oauth.access_token

  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret || !oauth.refresh_token) return null
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: oauth.refresh_token, grant_type: 'refresh_token' }),
    })
    const tokens = await tokenRes.json()
    if (!tokens.access_token) {
      console.error('[gsc-data] refresh failed:', tokens?.error)
      return null
    }
    const updated = { ...oauth, access_token: tokens.access_token, expires_at: Date.now() + ((tokens.expires_in || 3600) * 1000) }
    const { error } = await db.from('system_settings').upsert({ key: GSC_KEY, value: updated }, { onConflict: 'key' })
    if (error) console.error('[gsc-data] token save failed:', error.message)
    return tokens.access_token
  } catch (e) {
    console.error('[gsc-data] refresh error:', (e as Error).message)
    return null
  }
}

const ymd = (v: unknown, fallback: string) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fallback)
const pct = (n: number) => parseFloat((n * 100).toFixed(1))
const pos = (n: number) => parseFloat(n.toFixed(1))

async function google(token: string, url: string, init: RequestInit = {}) {
  const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) } })
  const text = await r.text()
  let body: any = null
  try { body = text ? JSON.parse(text) : null } catch { body = null }
  if (!r.ok || body?.error) {
    const msg = body?.error?.message || `Google API error ${r.status}`
    const e = new Error(msg) as Error & { status?: number }
    e.status = r.status
    throw e
  }
  return body
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const db = supabaseAdmin()
  const token = await getAccessToken(db)
  if (!token) return res.status(401).json({ error: 'Not connected to Google Search Console', connected: false })

  const q = req.method === 'GET' ? req.query : { ...req.query, ...(req.body || {}) }
  const type = String(q.type || '')
  const site = String(q.siteUrl || '')
  if (type !== 'sites' && !/^(https?:\/\/\S+\/|sc-domain:[a-z0-9.-]+)$/i.test(site)) return res.status(400).json({ error: 'Invalid siteUrl' })
  const today = new Date().toISOString().split('T')[0]
  const start = ymd(q.startDate, new Date(Date.now() - 28 * 86400000).toISOString().split('T')[0])
  const end = ymd(q.endDate, today)
  const query = (body: Record<string, unknown>) => google(token, `${API}/sites/${encodeURIComponent(site)}/searchAnalytics/query`, { method: 'POST', body: JSON.stringify({ startDate: start, endDate: end, ...body }) })

  try {
    if (req.method === 'GET' && type === 'sites') {
      const d = await google(token, `${API}/sites`)
      return res.status(200).json({ sites: (d?.siteEntry || []).filter((s: any) => s.permissionLevel !== 'siteUnverifiedUser') })
    }

    if (req.method === 'GET' && type === 'queries') {
      const limit = Math.min(250, Math.max(10, parseInt(String(q.limit || '100'), 10) || 100))
      const d = await query({ dimensions: ['query'], rowLimit: limit })
      const rows = (d?.rows || []).map((row: any) => ({ query: row.keys[0], clicks: row.clicks, impressions: row.impressions, ctr: pct(row.ctr), position: pos(row.position) }))
      return res.status(200).json({ rows, connected: true })
    }

    // Figures of named keywords: the list above only holds the site's most clicked queries.
    if (req.method === 'POST' && type === 'keywords') {
      const wanted = keywordList(q.keywords)
      const rows: { query: string; clicks: number; impressions: number; ctr: number; position: number }[] = []
      for (const expression of keywordFilters(wanted)) {
        const d = await query({ dimensions: ['query'], rowLimit: 1000, dimensionFilterGroups: [{ filters: [{ dimension: 'query', operator: 'includingRegex', expression }] }] })
        for (const row of d?.rows || []) rows.push({ query: row.keys[0], clicks: row.clicks, impressions: row.impressions, ctr: pct(row.ctr), position: pos(row.position) })
      }
      return res.status(200).json({ rows })
    }

    if (req.method === 'GET' && type === 'pages') {
      const d = await query({ dimensions: ['page'], rowLimit: 50 })
      const prefix = site.startsWith('sc-domain:') ? '' : site.replace(/\/$/, '')
      const rows = (d?.rows || []).map((row: any) => ({
        page: prefix && row.keys[0].startsWith(prefix) ? row.keys[0].slice(prefix.length) || '/' : row.keys[0],
        url: row.keys[0], clicks: row.clicks, impressions: row.impressions, ctr: pct(row.ctr), position: pos(row.position),
      }))
      return res.status(200).json({ rows, connected: true })
    }

    if (req.method === 'GET' && type === 'summary') {
      const d = await query({ dimensions: ['date'], rowLimit: 500 })
      const rows = d?.rows || []
      const clicks = rows.reduce((s: number, r: any) => s + r.clicks, 0)
      const impressions = rows.reduce((s: number, r: any) => s + r.impressions, 0)
      // CTR over the whole range and impression-weighted average position (not a mean of daily values).
      const weighted = rows.reduce((s: number, r: any) => s + r.position * r.impressions, 0)
      return res.status(200).json({
        clicks, impressions,
        ctr: impressions ? pct(clicks / impressions) : 0,
        position: impressions ? pos(weighted / impressions) : 0,
        chart: rows.map((r: any) => ({ date: r.keys[0], clicks: r.clicks, impressions: r.impressions })),
        connected: true,
      })
    }

    if (req.method === 'GET' && type === 'countries') {
      const d = await query({ dimensions: ['country'], rowLimit: 15 })
      return res.status(200).json({ rows: (d?.rows || []).map((row: any) => ({ country: row.keys[0], clicks: row.clicks, impressions: row.impressions, ctr: pct(row.ctr), position: pos(row.position) })) })
    }

    if (req.method === 'GET' && type === 'sitemaps') {
      const d = await google(token, `${API}/sites/${encodeURIComponent(site)}/sitemaps`)
      return res.status(200).json({
        sitemaps: (d?.sitemap || []).map((s: any) => ({
          path: s.path, lastSubmitted: s.lastSubmitted || null, lastDownloaded: s.lastDownloaded || null,
          isPending: !!s.isPending, errors: Number(s.errors || 0), warnings: Number(s.warnings || 0),
          submitted: (s.contents || []).reduce((n: number, c: any) => n + Number(c.submitted || 0), 0),
        })),
      })
    }

    // URL Inspection API: Google's real index status for one URL.
    if (req.method === 'GET' && type === 'inspect') {
      const url = String(q.url || '')
      if (!/^https?:\/\/\S+$/.test(url)) return res.status(400).json({ error: 'Invalid URL' })
      const d = await google(token, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
        method: 'POST', body: JSON.stringify({ inspectionUrl: url, siteUrl: site }),
      })
      const r = d?.inspectionResult?.indexStatusResult || {}
      return res.status(200).json({
        url,
        verdict: r.verdict || 'VERDICT_UNSPECIFIED',
        coverageState: r.coverageState || '',
        indexingState: r.indexingState || '',
        robotsTxtState: r.robotsTxtState || '',
        pageFetchState: r.pageFetchState || '',
        lastCrawlTime: r.lastCrawlTime || null,
        googleCanonical: r.googleCanonical || '',
        userCanonical: r.userCanonical || '',
        link: d?.inspectionResult?.inspectionResultLink || '',
      })
    }

    if (req.method === 'POST' && type === 'submit_sitemap') {
      const feed = String(q.feedpath || '')
      if (!/^https?:\/\/\S+$/.test(feed)) return res.status(400).json({ error: 'Invalid URL' })
      await google(token, `${API}/sites/${encodeURIComponent(site)}/sitemaps/${encodeURIComponent(feed)}`, { method: 'PUT' })
      return res.status(200).json({ success: true })
    }

    return res.status(400).json({ error: 'Invalid type' })
  } catch (err) {
    const e = err as Error & { status?: number }
    console.error('[gsc-data] error:', e?.message)
    // Google's own message (e.g. "User does not have sufficient permission for site …") helps the admin fix it.
    return res.status(e.status && e.status >= 400 && e.status < 500 ? 400 : 502).json({ error: e.message || 'Failed to load Search Console data', code: e.status === 403 ? 'gsc_forbidden' : undefined })
  }
}
