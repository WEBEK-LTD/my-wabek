/**
 * SEO Doctor checks (pure). Input: the crawled pages, robots.txt, sitemap.xml,
 * share-image probes, link probes and the stored settings. Output: issues with
 * a severity, the page and language, and a fix when one can be applied at
 * runtime (see fixes.ts), or `code: true` when the fix is a code change.
 */
import { robotsAllows } from '../audit'
import {
  BROKEN_OG_IMAGES, DEFAULT_SEO_LANG, SEO_LANGS, analyticsId, isSeoLang, langUrl, verificationToken,
  type SeoLang,
} from '../config'
import { focusKeyword, containsKeyword, STALE_TRACKED_KEYWORDS } from '../keywords'
import { PAGE_META, SITE_DEFAULTS } from '../page-meta'
import { repairSettingsObject, settingsArray, SEO_OBJECT_KEYS } from '../settings-repair'
import type { DoctorIssue, DoctorSeverity, FixSpec, PageRecord, ScanCounts } from './types'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export { STALE_DEFAULTS, NEW_FOCUS_KW } from '../keywords'
import { STALE_DEFAULTS, NEW_FOCUS_KW } from '../keywords'

export const LIMITS = {
  titleMax: 60, titleMin: 25, descMin: 100, descMax: 170, htmlKB: 350, jsKB: 900, thinWords: 250, thinDocsWords: 60,
}

export interface ImageProbe { status: number; type: string; bytes: number; width?: number; height?: number; error?: string }

export interface DoctorSettings {
  seo?: unknown
  webmaster?: unknown
  brand?: unknown
  pages?: unknown
  redirects?: unknown
  trackedKeywords?: unknown
}

export interface SiteContext {
  /** Site URL canonicals must use (config.siteUrl). */
  siteUrl: string
  pages: PageRecord[]
  robotsTxt: string | null
  sitemapXml: string | null
  sitemapStatus: number
  /** og:image URL → probe result. */
  images: Record<string, ImageProbe>
  /** Internal link path → HTTP status (links that are not crawled pages). */
  linkStatus: Record<string, number>
  /** First-load script src → size in KB. */
  scriptKB: Record<string, number>
  settings: DoctorSettings
  gscConnected?: boolean
  /** Paths whose head reads the `seo_pages` overrides (marketing pages and blog posts). */
  overridable: (path: string) => boolean
  /** Every known public path (for redirect suggestions). */
  knownPaths: string[]
}

/* ── helpers ── */

const hasArabic = (s: string) => /[؀-ۿ]/.test(s)
const arabicRatio = (s: string) => {
  const letters = s.replace(/[^\p{L}]/gu, '')
  if (!letters) return 0
  return (letters.match(/[؀-ۿ]/g) || []).length / letters.length
}

/** Language a record is in ('ar' for the bare URL of a site page). */
export const recLang = (p: Pick<PageRecord, 'lang' | 'docsLang'>): SeoLang => (p.docsLang || p.lang || DEFAULT_SEO_LANG) as SeoLang

/** Canonical URL a page should declare. */
export function expectedUrl(siteUrl: string, p: Pick<PageRecord, 'path' | 'lang' | 'kind'>): string {
  if (p.kind === 'docs') return siteUrl.replace(/\/+$/, '') + p.path
  return langUrl(siteUrl, p.path, p.lang)
}

export function normUrl(u: string): string {
  try {
    const x = new URL(u)
    x.hash = ''
    const params = new URLSearchParams(x.search)
    params.sort()
    const q = params.toString()
    return x.protocol + '//' + x.host.replace(/^www\./, '') + (x.pathname.replace(/\/+$/, '') || '/') + (q ? '?' + q : '')
  } catch { return u }
}

/** Stable issue id. */
export const issueId = (check: string, page = '', lang: string | null = null, extra = '') => [check, page, lang || '', extra].join('|')

const isNoindex = (p: PageRecord) => /noindex|none/i.test(p.robotsMeta) || /noindex|none/i.test(p.xRobotsTag)
const isOk = (p: PageRecord) => p.status >= 200 && p.status < 300 && !p.error

/** Pages that should be in search results (200, not noindex, not a probe). */
export const indexable = (p: PageRecord) => p.kind !== 'probe' && isOk(p) && !isNoindex(p)

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  const m = a.length, n = b.length
  if (!m) return n
  if (!n) return m
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[n]
}

/** Closest known public path for a broken link (same last segment, else a small edit distance), or null. */
export function suggestRedirect(path: string, known: string[]): string | null {
  const clean = (path.split(/[?#]/)[0].replace(/\/+$/, '') || '/').toLowerCase()
  if (known.includes(clean) && clean !== path) return clean
  const last = clean.split('/').filter(Boolean).pop() || ''
  const sameLast = known.filter(k => k !== '/' && (k.split('/').filter(Boolean).pop() || '') === last)
  if (last && sameLast.length === 1) return sameLast[0]
  let best: { p: string; d: number } | null = null
  for (const k of known) {
    const d = levenshtein(clean, k)
    if (!best || d < best.d) best = { p: k, d }
  }
  return best && best.d <= Math.max(2, Math.floor(clean.length / 8)) ? best.p : null
}

/* ── per page ── */

export function pageIssues(p: PageRecord, ctx: SiteContext): DoctorIssue[] {
  const out: DoctorIssue[] = []
  const lang = recLang(p)
  const langKey = p.kind === 'docs' ? p.docsLang || 'ar' : p.lang || 'ar'
  const add = (check: string, severity: DoctorSeverity, extra: Partial<DoctorIssue> = {}) =>
    out.push({ id: issueId(check, p.path, langKey, typeof extra.params?.key === 'string' ? extra.params.key : ''), check, severity, page: p.path, lang: langKey, ...extra })
  const canOverride = p.kind !== 'docs' && p.kind !== 'probe' && ctx.overridable(p.path)
  const metaFix = (fields: ('title' | 'description')[]): Partial<DoctorIssue> =>
    canOverride ? { fix: { type: 'page_meta', path: p.path, lang, fields } } : { code: true }

  if (p.kind === 'probe') return probeIssues(p, ctx)

  if (p.error || !p.status) { add('fetch_failed', 'error', { params: { error: p.error || 'no response' }, code: true }); return out }
  if (p.status >= 400) { add('http_status', 'error', { params: { status: p.status }, code: true }); return out }
  if (p.chain.length > 1) add('redirect_chain', 'warning', { params: { n: p.chain.length, to: p.finalUrl }, code: true })
  else if (p.chain.length === 1) add('redirected', 'notice', { params: { to: p.finalUrl }, code: true })

  const noindex = isNoindex(p)
  if (noindex) {
    const override = isObj(ctx.settings.pages) ? (ctx.settings.pages as Obj)[p.path] : null
    const byAdmin = isObj(override) && override.noindex === true
    add('noindex_public', 'error', {
      params: { robots: p.robotsMeta || p.xRobotsTag },
      ...(byAdmin ? { fix: { type: 'page_flag', path: p.path, flag: 'noindex', value: false } as FixSpec } : { code: true }),
    })
  }

  // Title
  if (!p.title) add('title_missing', 'error', metaFix(['title']))
  else {
    if (p.title.length > LIMITS.titleMax) add('title_long', 'warning', { params: { n: p.title.length, max: LIMITS.titleMax }, ...metaFix(['title']) })
    else if (p.title.length < LIMITS.titleMin) add('title_short', 'notice', { params: { n: p.title.length }, ...metaFix(['title']) })
    if (lang === 'ar' ? !hasArabic(p.title) : arabicRatio(p.title) > 0.3) add('title_lang', 'warning', { params: { expected: lang }, ...metaFix(['title']) })
  }
  // Description
  if (!p.description) add('desc_missing', 'error', metaFix(['description']))
  else {
    if (p.description.length < LIMITS.descMin) add('desc_short', 'warning', { params: { n: p.description.length }, ...metaFix(['description']) })
    else if (p.description.length > LIMITS.descMax) add('desc_long', 'notice', { params: { n: p.description.length }, ...metaFix(['description']) })
    if (lang === 'ar' ? !hasArabic(p.description) : arabicRatio(p.description) > 0.3) add('desc_lang', 'warning', { params: { expected: lang }, ...metaFix(['description']) })
  }
  // Headings
  if (p.h1.length === 0) add('h1_missing', 'error', { code: true })
  else if (p.h1.length > 1) add('h1_multiple', 'warning', { params: { n: p.h1.length }, code: true })

  // Canonical
  const expected = expectedUrl(ctx.siteUrl, p)
  if (!p.canonical) add('canonical_missing', 'error', { code: true })
  else if (!/^https?:\/\//i.test(p.canonical)) add('canonical_relative', 'warning', { params: { url: p.canonical }, code: true })
  else if (normUrl(p.canonical) !== normUrl(expected)) {
    const override = isObj(ctx.settings.pages) ? (ctx.settings.pages as Obj)[p.path] : null
    const byAdmin = isObj(override) && typeof override.canonical === 'string' && !!override.canonical
    add('canonical_other', byAdmin ? 'notice' : 'warning', {
      params: { url: p.canonical, expected },
      ...(byAdmin ? { fix: { type: 'page_flag', path: p.path, flag: 'canonical', value: null } as FixSpec } : { code: true }),
    })
  }

  // hreflang
  if (!noindex) {
    if (!p.hreflang.length) add('hreflang_missing', 'warning', { code: true })
    else {
      if (!p.hreflang.some(h => h.lang.toLowerCase() === 'x-default')) add('xdefault_missing', 'warning', { code: true })
      if (p.canonical && !p.hreflang.some(h => normUrl(h.href) === normUrl(p.canonical))) add('canonical_not_in_hreflang', 'warning', { params: { url: p.canonical }, code: true })
      const bad = p.hreflang.filter(h => h.lang !== 'x-default' && !isSeoLang(h.lang.slice(0, 2)))
      if (bad.length) add('hreflang_bad_code', 'warning', { params: { codes: bad.map(b => b.lang).join(', ') }, code: true })
    }
  }

  // <html lang/dir>
  if (!p.htmlLang) add('html_lang_missing', 'warning', { code: true })
  else if (p.htmlLang.slice(0, 2).toLowerCase() !== lang) add('html_lang_mismatch', 'warning', { params: { expected: lang, actual: p.htmlLang }, code: true })
  const wantDir = lang === 'ar' ? 'rtl' : 'ltr'
  if (p.htmlDir && p.htmlDir.toLowerCase() !== wantDir) add('html_dir_mismatch', 'warning', { params: { expected: wantDir, actual: p.htmlDir }, code: true })
  if (!p.hasViewport) add('no_viewport', 'error', { code: true })

  // Share tags
  const ogMissing = ['og:title', 'og:description', 'og:image', 'og:url'].filter(k => !p.og[k])
  if (ogMissing.length) add('og_missing', ogMissing.includes('og:image') ? 'error' : 'warning', { params: { tags: ogMissing.join(', ') }, code: true })
  const twMissing = ['twitter:card', 'twitter:title'].filter(k => !p.twitter[k])
  if (twMissing.length) add('twitter_missing', 'warning', { params: { tags: twMissing.join(', ') }, code: true })

  // Structured data
  if (p.jsonLdParseErrors) add('jsonld_parse', 'error', { params: { n: p.jsonLdParseErrors }, code: true })
  if (p.jsonLd.problems.length) add('jsonld_invalid', 'warning', { params: { problems: p.jsonLd.problems.slice(0, 5).join('; ') }, code: true })
  if (!p.jsonLd.types.length && !p.jsonLdParseErrors) add('jsonld_missing', 'notice', { code: true })

  // Content and weight
  if (p.imgNoAlt) add('img_no_alt', 'warning', { params: { n: p.imgNoAlt }, code: true })
  if (p.imgNoSize) add('img_no_size', 'notice', { params: { n: p.imgNoSize }, code: true })
  if (p.htmlKB > LIMITS.htmlKB) add('html_heavy', 'warning', { params: { kb: p.htmlKB }, code: true })
  const js = p.scripts.reduce((s, src) => s + (ctx.scriptKB[src] || 0), 0)
  if (js > LIMITS.jsKB) add('js_heavy', 'notice', { params: { kb: Math.round(js) }, code: true })
  const thin = p.kind === 'docs' ? LIMITS.thinDocsWords : LIMITS.thinWords
  if (p.kind !== 'legal' && p.wordCount < thin) add('thin_content', 'notice', { params: { n: p.wordCount }, code: true })
  if (p.ms > 3000) add('slow', 'notice', { params: { ms: p.ms }, code: true })

  // Focus keyword
  const kw = p.kind === 'docs' ? null : focusKeyword(p.path, lang)
  if (kw && !noindex) {
    if (p.title && !containsKeyword(p.title, kw, lang)) add('kw_title', 'warning', { params: { kw }, ...metaFix(['title']) })
    if (p.description && !containsKeyword(p.description, kw, lang)) add('kw_desc', 'warning', { params: { kw }, ...metaFix(['description']) })
    if (p.h1.length && !p.h1.some(h => containsKeyword(h, kw, lang))) add('kw_h1', 'notice', { params: { kw }, code: true })
  }
  return out
}

function probeIssues(p: PageRecord, ctx: SiteContext): DoctorIssue[] {
  const out: DoctorIssue[] = []
  const add = (check: string, severity: DoctorSeverity, params?: DoctorIssue['params']) =>
    out.push({ id: issueId(check, p.path), check, severity, page: p.path, lang: null, params, code: true })
  if (p.probe === 'not_found') {
    if (p.status !== 404) add('soft_404', 'error', { status: p.status })
    else if (!isNoindex(p)) add('notfound_indexable', 'warning')
  } else if (p.probe === 'trailing_slash') {
    const clean = p.path.replace(/\/+$/, '') || '/'
    let finalPath = ''
    try { finalPath = new URL(p.finalUrl).pathname } catch { /* keep '' */ }
    const redirected = p.chain.length > 0 && finalPath === clean
    const canonicalOk = !!p.canonical && normUrl(p.canonical) === normUrl(langUrl(ctx.siteUrl, clean, null))
    if (!redirected && !canonicalOk) add('trailing_slash', 'warning', { path: p.path })
  } else if (p.probe === 'private') {
    if (!/noindex/i.test(p.xRobotsTag) && !/noindex/i.test(p.robotsMeta)) add('private_indexable', 'warning', { path: p.path })
    else if (!/noindex/i.test(p.xRobotsTag)) add('private_no_header', 'notice', { path: p.path })
  }
  return out
}

/* ── site-wide ── */

export function duplicateIssues(pages: PageRecord[]): DoctorIssue[] {
  const out: DoctorIssue[] = []
  for (const field of ['title', 'description'] as const) {
    const groups = new Map<string, PageRecord[]>()
    for (const p of pages.filter(indexable)) {
      const v = p[field].trim().toLowerCase()
      if (!v) continue
      const key = recLang(p) + '\u0000' + v
      groups.set(key, [...(groups.get(key) || []), p])
    }
    for (const group of Array.from(groups.values())) {
      if (group.length < 2) continue
      // Keep the most important page (first in crawl order) and fix the others.
      for (const p of group.slice(1)) {
        const lang = recLang(p)
        out.push({
          id: issueId(field === 'title' ? 'dup_title' : 'dup_desc', p.path, p.kind === 'docs' ? p.docsLang || 'ar' : p.lang || 'ar'),
          check: field === 'title' ? 'dup_title' : 'dup_desc',
          severity: 'warning',
          page: p.path,
          lang: p.kind === 'docs' ? p.docsLang || 'ar' : p.lang || 'ar',
          params: { other: group[0].path, n: group.length },
          ...(p.kind !== 'docs' && p.kind !== 'probe' ? { fix: { type: 'page_meta', path: p.path, lang, fields: [field] } as FixSpec } : { code: true }),
        })
      }
    }
  }
  return out
}

/** hreflang must be reciprocal: if A lists B, B lists A. */
export function hreflangIssues(pages: PageRecord[], siteUrl: string): DoctorIssue[] {
  const byUrl = new Map<string, PageRecord>()
  for (const p of pages.filter(indexable)) byUrl.set(normUrl(expectedUrl(siteUrl, p)), p)
  const out: DoctorIssue[] = []
  for (const p of pages.filter(indexable)) {
    const self = normUrl(expectedUrl(siteUrl, p))
    for (const h of p.hreflang) {
      if (h.lang === 'x-default') continue
      const target = byUrl.get(normUrl(h.href))
      if (!target || target === p) continue
      if (!target.hreflang.some(x => normUrl(x.href) === self)) {
        const lang = p.kind === 'docs' ? p.docsLang || 'ar' : p.lang || 'ar'
        out.push({ id: issueId('hreflang_return', p.path, lang, h.lang), check: 'hreflang_return', severity: 'warning', page: p.path, lang, params: { target: h.href, key: h.lang }, code: true })
      }
    }
  }
  return out
}

export function parseSitemap(xml: string): string[] {
  return Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)).map(m => m[1].replace(/&amp;/g, '&'))
}

export function sitemapIssues(ctx: SiteContext): DoctorIssue[] {
  const out: DoctorIssue[] = []
  if (!ctx.sitemapXml || ctx.sitemapStatus !== 200) {
    out.push({ id: issueId('sitemap_unreachable'), check: 'sitemap_unreachable', severity: 'error', page: '/sitemap.xml', lang: null, params: { status: ctx.sitemapStatus }, code: true })
    return out
  }
  const locs = new Set(parseSitemap(ctx.sitemapXml).map(normUrl))
  const pagesOverrides = isObj(ctx.settings.pages) ? ctx.settings.pages as Obj : {}
  for (const p of ctx.pages) {
    if (p.kind === 'probe') continue
    const url = normUrl(expectedUrl(ctx.siteUrl, p))
    const lang = p.kind === 'docs' ? p.docsLang || 'ar' : p.lang || 'ar'
    const selfCanonical = !p.canonical || normUrl(p.canonical) === url
    if (indexable(p) && selfCanonical && !locs.has(url)) {
      const o = pagesOverrides[p.path]
      const excluded = isObj(o) && o.exclude_sitemap === true
      out.push({
        id: issueId('sitemap_missing', p.path, lang), check: 'sitemap_missing', severity: 'warning', page: p.path, lang, params: { url },
        ...(excluded ? { fix: { type: 'page_flag', path: p.path, flag: 'exclude_sitemap', value: false } as FixSpec } : { code: true }),
      })
    }
    if (locs.has(url) && (!indexable(p) || !selfCanonical)) {
      const reason = !isOk(p) ? `HTTP ${p.status}` : isNoindex(p) ? 'noindex' : 'canonical'
      out.push({
        id: issueId('sitemap_bad', p.path, lang), check: 'sitemap_bad', severity: 'error', page: p.path, lang, params: { url, reason },
        ...(p.kind !== 'docs' && ctx.overridable(p.path) ? { fix: { type: 'page_flag', path: p.path, flag: 'exclude_sitemap', value: true } as FixSpec } : { code: true }),
      })
    }
  }
  return out
}

export function robotsIssues(ctx: SiteContext): DoctorIssue[] {
  const out: DoctorIssue[] = []
  const add = (check: string, severity: DoctorSeverity, params?: DoctorIssue['params'], fix?: FixSpec) =>
    out.push({ id: issueId(check, '/robots.txt', null, typeof params?.path === 'string' ? params.path : ''), check, severity, page: '/robots.txt', lang: null, params, ...(fix ? { fix } : { code: true }) })
  const custom = !!str(repairSettingsObject(ctx.settings.seo).value.robots_txt) || !!str(repairSettingsObject(ctx.settings.webmaster).value.robots_txt)
  const reset: FixSpec | undefined = custom ? { type: 'reset_robots' } : undefined
  if (ctx.robotsTxt === null) { add('robots_unreachable', 'error'); return out }
  const blocked = ctx.pages.filter(p => p.kind !== 'probe' && indexable(p) && !robotsAllows(ctx.robotsTxt!, p.path + (p.lang && p.lang !== 'ar' && p.kind !== 'docs' ? `?lang=${p.lang}` : '')))
  const paths = Array.from(new Set(blocked.map(b => b.path)))
  for (const path of paths.slice(0, 20)) add('robots_blocks_page', 'error', { path }, reset)
  const assets = ['/_next/static/chunks/main.js', '/brand/logo-mark-512.png', '/og/wabek-og-ar.jpg']
  const blockedAssets = assets.filter(a => !robotsAllows(ctx.robotsTxt!, a))
  if (blockedAssets.length) add('robots_blocks_assets', 'warning', { paths: blockedAssets.join(', ') }, reset)
  if (!/^\s*sitemap\s*:/im.test(ctx.robotsTxt)) add('robots_no_sitemap', 'warning', undefined, reset)
  return out
}

/** Share image: 200, an image type, a sensible size (≥ 600×315, ≤ 5 MB, close to 1.91:1). */
export function imageIssues(ctx: SiteContext): DoctorIssue[] {
  const out: DoctorIssue[] = []
  const seo = repairSettingsObject(ctx.settings.seo).value
  const adminOg = str(seo.og_image)
  const pagesBy = new Map<string, PageRecord[]>()
  for (const p of ctx.pages.filter(indexable)) {
    const img = p.og['og:image']
    if (img) pagesBy.set(img, [...(pagesBy.get(img) || []), p])
  }
  for (const [url, probe] of Object.entries(ctx.images)) {
    const pages = pagesBy.get(url) || []
    const isAdmin = !!adminOg && (url === adminOg || url.endsWith(adminOg))
    const fix: FixSpec | undefined = isAdmin ? { type: 'set_seo_field', field: 'og_image', value: '' } : undefined
    const base = { page: pages[0]?.path || '', lang: null, params: { url, pages: pages.length } as Record<string, string | number> }
    let problem: { check: string; severity: DoctorSeverity; extra?: Record<string, string | number> } | null = null
    if (probe.error || probe.status !== 200) problem = { check: 'og_image_broken', severity: 'error', extra: { status: probe.status || 0 } }
    else if (!/^image\//i.test(probe.type)) problem = { check: 'og_image_type', severity: 'error', extra: { type: probe.type || '?' } }
    else if (probe.bytes > 5 * 1024 * 1024) problem = { check: 'og_image_heavy', severity: 'warning', extra: { kb: Math.round(probe.bytes / 1024) } }
    else if (probe.width && probe.height) {
      const ratio = probe.width / probe.height
      if (probe.width < 600 || probe.height < 315) problem = { check: 'og_image_small', severity: 'warning', extra: { w: probe.width, h: probe.height } }
      else if (ratio < 1.6 || ratio > 2.2) problem = { check: 'og_image_ratio', severity: 'warning', extra: { w: probe.width, h: probe.height } }
    }
    if (problem) {
      out.push({
        id: issueId(problem.check, '', null, url), check: problem.check, severity: problem.severity, ...base,
        params: { ...base.params, ...(problem.extra || {}) },
        ...(fix ? { fix, safe: true } : { code: true }),
      })
    }
  }
  return out
}

/** Internal links that lead to an error page (with a redirect proposal when an obvious target exists). */
export function linkIssues(ctx: SiteContext): DoctorIssue[] {
  const out: DoctorIssue[] = []
  const crawled = new Map<string, PageRecord>()
  for (const p of ctx.pages) crawled.set(p.path + (p.lang && p.lang !== 'ar' && p.kind !== 'docs' ? `?lang=${p.lang}` : ''), p)
  const status = (link: string): number | null => {
    const c = crawled.get(link) || crawled.get(link.split('?')[0])
    if (c && c.kind !== 'probe') return c.status
    return ctx.linkStatus[link] ?? ctx.linkStatus[link.split('?')[0]] ?? null
  }
  const seen = new Set<string>()
  for (const p of ctx.pages.filter(indexable)) {
    for (const link of p.links) {
      const s = status(link)
      if (s === null || s < 400 || seen.has(link)) continue
      seen.add(link)
      const from = link.split(/[?#]/)[0]
      const to = s === 404 ? suggestRedirect(from, ctx.knownPaths) : null
      out.push({
        id: issueId('broken_link', from), check: 'broken_link', severity: 'error', page: p.path, lang: p.kind === 'docs' ? p.docsLang || 'ar' : p.lang || 'ar',
        params: { link, status: s, ...(to ? { to } : {}) },
        ...(to && to !== from ? { fix: { type: 'add_redirect', from, to } as FixSpec, safe: true } : { code: true }),
      })
    }
  }
  return out
}

/** Settings a top site needs, corrupted values and stale defaults. */
export function settingsIssues(ctx: SiteContext): DoctorIssue[] {
  const out: DoctorIssue[] = []
  const add = (check: string, severity: DoctorSeverity, extra: Partial<DoctorIssue> = {}) =>
    out.push({ id: issueId(check, '', null, typeof extra.params?.key === 'string' ? extra.params.key : ''), check, severity, page: '', lang: null, ...extra })

  const raw: Record<string, unknown> = { seo_settings: ctx.settings.seo, webmaster_settings: ctx.settings.webmaster, brand_settings: ctx.settings.brand, seo_pages: ctx.settings.pages }
  for (const key of SEO_OBJECT_KEYS) {
    const r = repairSettingsObject(raw[key])
    if (r.repaired) add('settings_corrupted', 'error', { params: { key, problems: r.problems.join(', '), chars: r.charKeys }, fix: { type: 'repair_settings', key }, safe: true })
  }

  const seo = repairSettingsObject(ctx.settings.seo).value
  const web = repairSettingsObject(ctx.settings.webmaster).value
  const brand = repairSettingsObject(ctx.settings.brand).value

  if (seo.index_site === false) add('site_noindex', 'error', { fix: { type: 'set_seo_field', field: 'index_site', value: true } })

  const google = verificationToken(web.google_site_verification) || verificationToken(seo.gsc_verify)
  if (!google && !ctx.gscConnected) add('gsc_missing', 'warning', { manual: 'analytics' })
  if (!verificationToken(web.bing_site_verification) && !verificationToken(seo.bing_verify)) add('bing_missing', 'notice', { manual: 'analytics' })
  if (!analyticsId('ga4', seo.ga_id) && !analyticsId('gtm', seo.gtm_id)) add('ga4_missing', 'warning', { manual: 'analytics' })
  for (const [field, kind] of [['ga_id', 'ga4'], ['gtm_id', 'gtm'], ['fb_pixel', 'metaPixel']] as const) {
    if (str(seo[field]) && !analyticsId(kind, seo[field])) add('analytics_invalid', 'warning', { params: { key: field }, manual: 'analytics' })
  }

  const sameAs = Array.isArray(seo.org_same_as) ? seo.org_same_as : String(seo.org_same_as || '').split(/[\s,]+/).filter(Boolean)
  if (!sameAs.length) add('same_as_missing', 'warning', { manual: 'schema' })
  if (!str(seo.org_name)) add('org_name_missing', 'notice', { fix: { type: 'set_seo_field', field: 'org_name', value: 'WABEK' }, safe: true })
  if (!str(seo.org_legal_name)) add('org_legal_missing', 'notice', { fix: { type: 'set_seo_field', field: 'org_legal_name', value: 'WEBEK LTD' }, safe: true })
  if (!str(seo.org_email)) add('org_email_missing', 'warning', { fix: { type: 'set_seo_field', field: 'org_email', value: 'support@waabek.com' }, safe: true })
  if (!str(seo.org_logo) && !str(brand.logo_url)) add('org_logo_missing', 'notice', { fix: { type: 'set_seo_field', field: 'org_logo', value: '/brand/logo-mark-512.png' }, safe: true })

  const og = str(seo.og_image)
  if (BROKEN_OG_IMAGES.includes(og)) add('og_default_broken', 'error', { params: { url: og }, fix: { type: 'set_seo_field', field: 'og_image', value: '' }, safe: true })

  const tpl = str(seo.title_template)
  if (tpl && !tpl.includes('%page%')) add('title_template_invalid', 'warning', { params: { value: tpl }, fix: { type: 'set_seo_field', field: 'title_template', value: '%page% | %site%' }, safe: true })

  for (const [field, stale] of Object.entries(STALE_DEFAULTS)) {
    if (stale.includes(str(seo[field]))) {
      const value = field === 'site_title' ? SITE_DEFAULTS.en.title : field === 'site_description' ? SITE_DEFAULTS.en.description : NEW_FOCUS_KW
      add('stale_default', 'warning', { params: { key: field }, fix: { type: 'set_seo_field', field, value }, safe: true })
    }
  }

  const i18n = isObj(seo.i18n) ? seo.i18n : {}
  for (const l of SEO_LANGS) {
    const d = isObj(i18n[l]) ? i18n[l] as Obj : {}
    if (!str(d.title) || !str(d.description)) {
      add('lang_defaults_missing', 'notice', {
        lang: l, params: { key: l },
        fix: { type: 'set_i18n_default', lang: l, ...(str(d.title) ? {} : { title: SITE_DEFAULTS[l].title }), ...(str(d.description) ? {} : { description: SITE_DEFAULTS[l].description }) },
        safe: true,
      })
    }
  }

  const tracked = settingsArray(ctx.settings.trackedKeywords) as { kw?: unknown }[]
  const kws = new Set(tracked.map(k => String(k?.kw || '')))
  const stale = STALE_TRACKED_KEYWORDS.filter(k => kws.has(k)).length
  const missingFocus = Object.keys(PAGE_META).some(path => SEO_LANGS.some(l => { const f = focusKeyword(path, l); return !!f && !kws.has(f) }))
  if (stale || missingFocus) add('tracked_keywords', 'notice', { params: { stale }, fix: { type: 'tracked_keywords' }, safe: true })
  return out
}

const SETTING_CHECKS = new Set(['settings_corrupted', 'org_name_missing', 'org_legal_missing', 'org_email_missing', 'org_logo_missing', 'og_default_broken', 'title_template_invalid', 'stale_default', 'lang_defaults_missing', 'tracked_keywords'])

/**
 * The fix of a scanned issue as it is needed now, or null when the settings
 * changed since the scan: a fix of an old scan must not empty the share image
 * or fill a field that somebody has set in the meantime.
 */
export function currentFix(issue: DoctorIssue, settings: DoctorSettings): FixSpec | null {
  if (!issue.fix || !issue.safe) return null
  if (SETTING_CHECKS.has(issue.check)) {
    const now = settingsIssues({ settings } as SiteContext).find(i => i.id === issue.id)
    return now?.safe && now.fix ? now.fix : null
  }
  if (issue.fix.type === 'set_seo_field' && issue.fix.field === 'og_image') {
    const og = str(repairSettingsObject(settings.seo).value.og_image)
    return og && String(issue.params?.url || '').endsWith(og) ? issue.fix : null
  }
  if (issue.fix.type === 'add_redirect') {
    const from = issue.fix.from
    return (settingsArray(settings.redirects) as { from?: unknown }[]).some(r => r?.from === from) ? null : issue.fix
  }
  return issue.fix
}

/* ── all together ── */

export function runChecks(ctx: SiteContext): DoctorIssue[] {
  const issues = [
    ...settingsIssues(ctx),
    ...ctx.pages.flatMap(p => pageIssues(p, ctx)),
    ...duplicateIssues(ctx.pages),
    ...hreflangIssues(ctx.pages, ctx.siteUrl),
    ...sitemapIssues(ctx),
    ...robotsIssues(ctx),
    ...imageIssues(ctx),
    ...linkIssues(ctx),
  ]
  // One issue per id (the same problem found twice keeps its first report).
  const seen = new Set<string>()
  return issues.filter(i => (seen.has(i.id) ? false : (seen.add(i.id), true)))
}

const WEIGHT: Record<DoctorSeverity, number> = { error: 12, warning: 4, notice: 1 }

/** 0–100: average page health minus site-wide problems. */
export function computeScore(issues: DoctorIssue[], pages: number): number {
  if (!pages) return 0
  let pageLoss = 0
  let siteLoss = 0
  for (const i of issues) {
    if (i.page && i.page !== '/robots.txt' && i.page !== '/sitemap.xml' && i.check !== 'broken_link') pageLoss += WEIGHT[i.severity]
    else siteLoss += WEIGHT[i.severity] / 2
  }
  const perPage = Math.min(100, pageLoss / pages * 2)
  return Math.max(0, Math.min(100, Math.round(100 - perPage - Math.min(40, siteLoss))))
}

export function countIssues(issues: DoctorIssue[], pages: number): ScanCounts {
  return {
    error: issues.filter(i => i.severity === 'error').length,
    warning: issues.filter(i => i.severity === 'warning').length,
    notice: issues.filter(i => i.severity === 'notice').length,
    pages,
    fixable: issues.filter(i => i.fix).length,
  }
}

/** Opened / closed issue ids against the previous scan. */
export function diffIssues(prev: { id: string }[] | null | undefined, next: { id: string }[]): { opened: string[]; closed: string[] } {
  const before = new Set((prev || []).map(i => i.id))
  const after = new Set(next.map(i => i.id))
  return { opened: Array.from(after).filter(id => !before.has(id)), closed: Array.from(before).filter(id => !after.has(id)) }
}

/** Image dimensions from the first bytes of a PNG, JPEG, GIF or WebP file. */
export function imageSize(buf: Uint8Array): { width: number; height: number } | null {
  const u16be = (o: number) => (buf[o] << 8) | buf[o + 1]
  const u32be = (o: number) => ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0
  const u16le = (o: number) => buf[o] | (buf[o + 1] << 8)
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { width: u32be(16), height: u32be(20) }
  if (buf.length >= 10 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return { width: u16le(6), height: u16le(8) }
  if (buf.length >= 30 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45) {
    const kind = String.fromCharCode(buf[12], buf[13], buf[14], buf[15])
    if (kind === 'VP8X') return { width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)), height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)) }
    if (kind === 'VP8 ') return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff }
    if (kind === 'VP8L') { const b = buf.slice(21, 25); return { width: 1 + (((b[1] & 0x3f) << 8) | b[0]), height: 1 + (((b[3] & 0xf) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6)) } }
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let o = 2
    while (o + 9 < buf.length) {
      if (buf[o] !== 0xff) { o++; continue }
      const marker = buf[o + 1]
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: u16be(o + 5), width: u16be(o + 7) }
      o += 2 + u16be(o + 2)
    }
  }
  return null
}
