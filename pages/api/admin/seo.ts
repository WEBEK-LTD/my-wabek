import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'
import { redactSecrets, restoreRedacted } from '@/lib/settings'
import { normalizePages, type PageOverride } from '@/lib/seo/config'
import { normalizeRedirects } from '@/lib/seo/redirects'
import { invalidateSeoCache } from '@/lib/seo/server'
import { settingsObject } from '@/lib/seo/settings-repair'
import { cleanSeo } from '@/lib/seo/save'

export const config = { api: { bodyParser: { sizeLimit: '6mb' } } }

const SEO_KEY = 'seo_settings'
const BRAND_KEY = 'brand_settings'
const SMTP_KEY = 'smtp_settings'
const PUSH_KEY = 'push_settings'
const WEBMASTER_KEY = 'webmaster_settings'
const PAGES_KEY = 'seo_pages'
const REDIRECTS_KEY = 'seo_redirects'
const SCANS_KEY = 'seo_doctor_scans'

/** Verification tokens / robots.txt (admin Integrations section and the SEO manager). */
const WEBMASTER_FIELDS = ['google_site_verification', 'bing_site_verification', 'pinterest_verification', 'yandex_verification', 'baidu_verification', 'norton_verification', 'robots_txt'] as const
function cleanWebmaster(v: Record<string, unknown>, prev: unknown): Record<string, string> {
  // Fields not sent keep their stored value (the two admin forms each send their own subset).
  const out: Record<string, string> = {}
  const old = settingsObject(prev)
  for (const f of WEBMASTER_FIELDS) {
    const raw = f in v ? v[f] : old[f]
    if (typeof raw !== 'string') continue
    out[f] = raw.trim().slice(0, f === 'robots_txt' ? 10000 : 500)
  }
  return out
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** When the SEO Doctor last finished a scan (null = never). */
function lastScanAt(scans: unknown): string | null {
  const last = Array.isArray(scans) ? scans[scans.length - 1] : null
  return isObj(last) && typeof last.finishedAt === 'string' ? last.finishedAt : null
}

/** One page's texts put into the stored overrides; everything else of the page stays ('' removes a text). */
function withPageTexts(stored: unknown, page: Record<string, unknown>): Record<string, PageOverride> | null {
  const path = typeof page.path === 'string' ? page.path : ''
  if (!normalizePages({ [path]: { noindex: true } })[path]) return null
  const pages = normalizePages(stored)
  const cur = pages[path] || {}
  const merged: Record<string, unknown> = { ...cur }
  for (const k of ['title', 'description'] as const) if (isObj(page[k])) merged[k] = { ...(cur[k] || {}), ...page[k] }
  const next = normalizePages({ [path]: merged })
  delete pages[path]
  return { ...pages, ...next }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  const keys = [SEO_KEY, BRAND_KEY, SMTP_KEY, PUSH_KEY, WEBMASTER_KEY, PAGES_KEY, REDIRECTS_KEY, SCANS_KEY]
  const load = async () => {
    const { data: rows, error } = await db.from('system_settings').select('key, value').in('key', keys)
    if (error) throw new Error(error.message)
    const map = Object.fromEntries((rows || []).map(r => [r.key, r.value])) as Record<string, unknown>
    // Objects stored as JSON text or with character keys are repaired on read (never spread as strings).
    for (const k of [SEO_KEY, BRAND_KEY, WEBMASTER_KEY, PAGES_KEY]) if (k in map) map[k] = settingsObject(map[k])
    return map
  }

  if (req.method === 'GET') {
    let map: Record<string, unknown>
    try { map = await load() } catch (e) {
      console.error('[admin seo] load failed:', (e as Error).message)
      return res.status(500).json({ error: 'Failed to load settings' })
    }
    return res.status(200).json({
      seo: map[SEO_KEY] || {},
      brand: map[BRAND_KEY] || {},
      // SMTP password / VAPID private key are masked; sending the mask back keeps them.
      smtp: redactSecrets(map[SMTP_KEY] || {}),
      push: redactSecrets(map[PUSH_KEY] || {}),
      webmaster: map[WEBMASTER_KEY] || {},
      pages: normalizePages(map[PAGES_KEY]),
      redirects: normalizeRedirects(map[REDIRECTS_KEY]),
      doctor_scan_at: lastScanAt(map[SCANS_KEY]),
      // What the server is configured with (no values).
      env: {
        site_url: process.env.NEXT_PUBLIC_APP_URL || '',
        gsc_oauth: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
        pagespeed_key: !!process.env.GOOGLE_PAGESPEED_API_KEY,
      },
    })
  }

  if (req.method === 'PUT') {
    const { seo, brand, smtp, push, webmaster, pages, page, redirects } = req.body || {}
    let map: Record<string, unknown>
    try { map = await load() } catch (e) {
      console.error('[admin seo] load failed:', (e as Error).message)
      return res.status(500).json({ error: 'Failed to load settings' })
    }
    const changed: string[] = []

    const save = async (key: string, value: unknown) => {
      const { error } = await db.from('system_settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' })
      if (error) throw new Error(`${key}: ${error.message}`)
      changed.push(key)
    }

    let seoValue: Record<string, unknown> | null = null
    if (isObj(seo)) {
      const r = cleanSeo(seo, map[SEO_KEY])
      if (r.error) return res.status(400).json({ error: r.error })
      seoValue = r.value
    }
    if (redirects !== undefined && !Array.isArray(redirects)) return res.status(400).json({ error: 'redirects must be an array' })
    if (pages !== undefined && !isObj(pages)) return res.status(400).json({ error: 'pages must be an object' })

    // `page`: the texts of one page, without sending (and overwriting) all the others.
    const pagesValue = isObj(pages) ? normalizePages(pages) : isObj(page) ? withPageTexts(map[PAGES_KEY], page) : undefined
    if (pagesValue === null) return res.status(400).json({ error: 'Invalid path' })

    try {
      if (seoValue) await save(SEO_KEY, seoValue)
      if (isObj(brand)) await save(BRAND_KEY, brand)
      if (isObj(smtp)) await save(SMTP_KEY, restoreRedacted(smtp, map[SMTP_KEY]))
      if (isObj(push)) await save(PUSH_KEY, restoreRedacted(push, map[PUSH_KEY]))
      if (isObj(webmaster)) await save(WEBMASTER_KEY, cleanWebmaster(webmaster, map[WEBMASTER_KEY]))
      if (pagesValue) await save(PAGES_KEY, pagesValue)
      if (Array.isArray(redirects)) await save(REDIRECTS_KEY, normalizeRedirects(redirects))
    } catch (e) {
      console.error('[admin seo] save failed:', (e as Error).message)
      return res.status(500).json({ error: 'Failed to save settings' })
    }

    if (changed.length) {
      invalidateSeoCache()
      await logAction({ userId: admin.userId, action: 'admin_settings_update', resource: 'system_settings', details: { keys: changed }, ipAddress: getClientIp(req) })
    }
    return res.status(200).json({
      success: true,
      ...(Array.isArray(redirects) ? { redirects: normalizeRedirects(redirects) } : {}),
      ...(pagesValue ? { pages: pagesValue } : {}),
    })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
