/**
 * SEO configuration shared by the public site, the sitemap/robots routes,
 * the redirect middleware and the admin SEO manager.
 *
 * Isomorphic: no server-only imports here. Values come from system_settings
 * (seo_settings, webmaster_settings, brand_settings, seo_pages) and are
 * normalised by `normalizeSeoConfig` into a PublicSeoConfig that only holds
 * non-secret values, so it can be passed to the browser.
 */
import { settingsObject } from './settings-repair'
import { DEFAULT_TITLE_TEMPLATE, SITE_DEFAULTS, type PageMeta } from './site-defaults'

export const SEO_LANGS = ['ar', 'en', 'fr', 'tr'] as const
export type SeoLang = typeof SEO_LANGS[number]
/** Public pages are rendered in Arabic when the URL names no language. */
export const DEFAULT_SEO_LANG: SeoLang = 'ar'
export const OG_LOCALE: Record<SeoLang, string> = { ar: 'ar_AR', en: 'en_US', fr: 'fr_FR', tr: 'tr_TR' }
export const DEFAULT_SITE_URL = 'https://waabek.com'
export const DEFAULT_SITE_NAME = 'WABEK'
export const DEFAULT_LEGAL_NAME = 'WEBEK LTD'
export const DEFAULT_ORG_EMAIL = 'support@waabek.com'

/** Built-in 1200×630 share image per language (public/og, made by scripts/seo/og-image.mjs). */
export const DEFAULT_OG_IMAGE: Record<SeoLang, string> = {
  ar: '/og/wabek-og-ar.jpg', en: '/og/wabek-og-en.jpg', fr: '/og/wabek-og-fr.jpg', tr: '/og/wabek-og-tr.jpg',
}
/** The old default that never existed on the site (404): treated as "not set". */
export const BROKEN_OG_IMAGES = ['https://waabek.com/og-image.jpg', 'https://waabek.com/og-image.png', '/og-image.jpg', '/og-image.png']

export const isSeoLang = (v: unknown): v is SeoLang => typeof v === 'string' && (SEO_LANGS as readonly string[]).includes(v)

/** `?lang=xx` (string or string[]) → SeoLang, else null. */
export function queryLang(v: unknown): SeoLang | null {
  const s = Array.isArray(v) ? v[0] : v
  return isSeoLang(s) ? s : null
}

/** Language named in a URL's query string (`/pricing?lang=fr`), else null. */
export function urlQueryLang(url: string | null | undefined): SeoLang | null {
  const q = (url || '').split('#')[0].split('?')[1]
  if (!q) return null
  const m = q.match(/(?:^|&)lang=([a-z]{2})(?:&|$)/)
  return m ? queryLang(m[1]) : null
}

/**
 * URL of a public page in a language. Arabic (the default render language)
 * lives on the bare URL, which is also the x-default; the other languages
 * use `?lang=xx` on the same path.
 */
export function langUrl(siteUrl: string, path: string, lang: SeoLang | null): string {
  const base = siteUrl.replace(/\/+$/, '')
  const p = path === '/' ? '' : path
  if (!lang || lang === DEFAULT_SEO_LANG) return base + (p || '/')
  return base + (p || '/') + '?lang=' + lang
}

/** Never indexed and never a redirect source (also disallowed in the default robots.txt). */
const PRIVATE_RE = /^\/(dashboard|admin|api|auth|_next|l|wix-setup)(\/|$)/
/** Sent with `X-Robots-Tag: noindex` (next.config.js headers): app shells, API and sign-in screens. */
export const NOINDEX_PATH_PREFIXES = ['/dashboard', '/admin', '/api', '/auth'] as const
export const isPrivatePath = (path: string) => PRIVATE_RE.test(path)

export function defaultRobotsTxt(siteUrl: string): string {
  const base = (siteUrl || DEFAULT_SITE_URL).replace(/\/+$/, '')
  return [
    '# WABEK robots.txt: public pages, docs and assets are open; the app, API and sign-in are not.',
    'User-agent: *',
    'Allow: /',
    'Allow: /_next/static/',
    'Disallow: /dashboard/',
    'Disallow: /admin/',
    'Disallow: /api/',
    'Disallow: /auth/',
    'Disallow: /l/',
    'Disallow: /wix-setup',
    'Disallow: /sign/',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n')
}

/** The placeholder the admin Integrations form starts with: not a real choice, so the safer default is used. */
const SETTINGS_PLACEHOLDER = /^User-agent: \*\s*Allow: \/\s*Sitemap: \S+\s*$/

/** Saved robots.txt (admin SEO first, then admin Integrations), else the default; always names the sitemap. */
export function robotsBody(seoRobots: unknown, webRobots: unknown, siteUrl: string): string {
  const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/\r/g, '').trim().slice(0, 10000) : '')
  let body = clean(seoRobots)
  if (!body) {
    const web = clean(webRobots)
    if (web && !SETTINGS_PLACEHOLDER.test(web)) body = web
  }
  if (!body) return defaultRobotsTxt(siteUrl)
  if (!/^\s*sitemap\s*:/im.test(body)) body += `\n\nSitemap: ${siteUrl.replace(/\/+$/, '')}/sitemap.xml`
  return body + '\n'
}

/* ── Settings ──────────────────────────────────────────────────────────── */

export type LangText = Partial<Record<SeoLang, string>>

export interface PageOverride {
  title?: LangText
  description?: LangText
  og_image?: string
  noindex?: boolean
  /** Absolute canonical URL (another page that should rank instead). */
  canonical?: string
  /** Leave out of sitemap.xml (noindex pages are always left out). */
  exclude_sitemap?: boolean
}

export interface CustomHeadTag { tag: 'meta' | 'link'; attrs: Record<string, string> }

export interface PublicSeoConfig {
  siteUrl: string
  siteName: string
  titleTemplate: string
  /**
   * Code defaults (lib/seo/page-meta.ts) of the pages this config is used for: set by withSeo
   * for the rendered page only, so the browser never downloads the whole table.
   */
  pageDefaults?: Record<string, PageMeta>
  /** Title template per language (falls back to `titleTemplate`). */
  titleTemplates: Partial<Record<SeoLang, string>>
  /** Default title/description per language (fallbacks for pages that set none). */
  defaults: Record<SeoLang, { title: string; description: string }>
  ogImage: string
  twitterHandle: string
  twitterCard: 'summary_large_image' | 'summary'
  indexSite: boolean
  verification: { google: string; bing: string; yandex: string; pinterest: string; baidu: string }
  analytics: { ga4: string; gtm: string; metaPixel: string; hotjar: string; clarity: string }
  /** 'banner': analytics load only after the visitor accepts the cookie banner. */
  consent: 'none' | 'banner'
  organization: { name: string; legalName: string; logo: string; sameAs: string[]; email: string; phone: string }
  /** Custom JSON-LD saved in the admin (homepage), validated JSON strings. */
  schemas: Record<string, string>
  customHead: CustomHeadTag[]
  pages: Record<string, PageOverride>
  logo: string
  favicon: string
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Absolute http(s) URL (or a site-relative path when `relative` is allowed), else ''. */
export function cleanUrl(v: unknown, relative = false): string {
  const s = str(v, 2000)
  if (!s) return ''
  if (relative && s.startsWith('/') && !s.startsWith('//')) return s
  try {
    const u = new URL(s)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : ''
  } catch { return '' }
}

/** Site origin without trailing slash ('' when invalid). */
export function cleanOrigin(v: unknown): string {
  const u = cleanUrl(v)
  if (!u) return ''
  try { return new URL(u).origin } catch { return '' }
}

/** Accepts a bare token or a pasted `<meta ... content="token">` / `content="token"`. */
export function verificationToken(v: unknown): string {
  const s = str(v, 500)
  if (!s) return ''
  const m = s.match(/content\s*=\s*["']([^"']+)["']/i)
  const token = (m ? m[1] : s).trim()
  return /^[A-Za-z0-9_\-.:=+/]{1,200}$/.test(token) ? token : ''
}

const ID_RULES = {
  ga4: /^G-[A-Z0-9]{4,20}$/i,
  gtm: /^GTM-[A-Z0-9]{4,12}$/i,
  metaPixel: /^\d{6,20}$/,
  hotjar: /^\d{3,12}$/,
  clarity: /^[a-z0-9]{6,20}$/i,
}
export function analyticsId(kind: keyof typeof ID_RULES, v: unknown): string {
  const s = str(v, 40)
  // Legacy UA-… ids are still accepted for GA (gtag handles them).
  if (kind === 'ga4' && /^UA-\d{4,12}-\d{1,4}$/i.test(s)) return s.toUpperCase()
  return ID_RULES[kind].test(s) ? s : ''
}

/** Only <meta> and <link> tags with plain attributes are kept from the "custom head" field. */
export function parseCustomHead(raw: unknown): CustomHeadTag[] {
  const s = str(raw, 10000)
  if (!s) return []
  const out: CustomHeadTag[] = []
  const re = /<(meta|link)\b([^>]*?)\/?>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(s)) && out.length < 30) {
    const tag = m[1].toLowerCase() as 'meta' | 'link'
    const attrs: Record<string, string> = {}
    const ar = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g
    let a: RegExpExecArray | null
    while ((a = ar.exec(m[2]))) {
      const name = a[1].toLowerCase()
      const value = a[3] ?? a[4] ?? ''
      if (name.startsWith('on') || name === 'style') continue
      if ((name === 'href' || name === 'content') && /^\s*javascript:/i.test(value)) continue
      attrs[name] = value.slice(0, 1000)
    }
    // No redirects or cookies from <head>, and a <meta> must say what it is.
    if (/refresh|set-cookie/i.test(attrs['http-equiv'] || '')) continue
    if (tag === 'meta' && !(attrs.name || attrs.property || attrs['http-equiv'] || attrs.itemprop)) continue
    if (tag === 'link' && !(attrs.rel && attrs.href)) continue
    if (tag === 'link' && /stylesheet|import|preload|modulepreload/i.test(attrs.rel || '')) continue
    if (Object.keys(attrs).length) out.push({ tag, attrs })
  }
  return out
}

/** Inline favicon uploaded in the admin (kept only when small: it is part of every page). */
function smallDataImage(v: unknown): string {
  return typeof v === 'string' && v.length <= 60000 && /^data:image\/(png|x-icon|vnd\.microsoft\.icon|svg\+xml|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : ''
}

const SCHEMA_KEY = /^schema_[a-z0-9_]{1,40}$/

function langText(v: unknown, max: number): LangText {
  const out: LangText = {}
  if (!isObj(v)) return out
  for (const l of SEO_LANGS) { const s = str(v[l], max); if (s) out[l] = s }
  return out
}

export function normalizePageOverride(v: unknown): PageOverride | null {
  if (!isObj(v)) return null
  const o: PageOverride = {}
  const title = langText(v.title, 200)
  const description = langText(v.description, 400)
  if (Object.keys(title).length) o.title = title
  if (Object.keys(description).length) o.description = description
  const og = cleanUrl(v.og_image, true)
  if (og) o.og_image = og
  if (v.noindex === true) o.noindex = true
  const canonical = cleanUrl(v.canonical)
  if (canonical) o.canonical = canonical
  if (v.exclude_sitemap === true) o.exclude_sitemap = true
  return Object.keys(o).length ? o : null
}

/** Cleans the `seo_pages` map: only `/path` keys outside the private areas. */
export function normalizePages(v: unknown): Record<string, PageOverride> {
  const out: Record<string, PageOverride> = {}
  if (!isObj(v)) return out
  for (const [k, raw] of Object.entries(v)) {
    if (!/^\/[A-Za-z0-9\-._~/%]*$/.test(k) || k.length > 300 || isPrivatePath(k)) continue
    const o = normalizePageOverride(raw)
    if (o) out[k] = o
  }
  return out
}

export interface RawSeoSettings { seo?: unknown; webmaster?: unknown; brand?: unknown; pages?: unknown }

export function normalizeSeoConfig(raw: RawSeoSettings, envSiteUrl?: string): PublicSeoConfig {
  // Stored values may be JSON text or carry character keys (see settings-repair.ts).
  const seo = settingsObject(raw.seo)
  const web = settingsObject(raw.webmaster)
  const brand = settingsObject(raw.brand)

  const siteUrl = cleanOrigin(seo.canonical) || cleanOrigin(envSiteUrl) || DEFAULT_SITE_URL
  const siteName = str(seo.site_name, 80) || str(brand.app_name, 80) || DEFAULT_SITE_NAME

  // Per-language defaults saved in the admin, else the code defaults of that language. The
  // single-language legacy fields (site_title / site_description) are a last resort only: they
  // were one English text served to every language.
  const legacyTitle = str(seo.site_title, 200) || str(seo.meta_title, 200)
  const legacyDesc = str(seo.site_description, 400) || str(seo.meta_description, 400)
  const i18n = isObj(seo.i18n) ? seo.i18n : {}
  const defaults = {} as PublicSeoConfig['defaults']
  const titleTemplates: PublicSeoConfig['titleTemplates'] = {}
  for (const l of SEO_LANGS) {
    const d = isObj(i18n[l]) ? (i18n[l] as Obj) : {}
    defaults[l] = {
      title: str(d.title, 200) || SITE_DEFAULTS[l].title || legacyTitle,
      description: str(d.description, 400) || SITE_DEFAULTS[l].description || legacyDesc,
    }
    const tl = str(d.template, 120)
    if (tl.includes('%page%')) titleTemplates[l] = tl
  }

  const schemas: Record<string, string> = {}
  for (const [k, v] of Object.entries(seo)) {
    if (!SCHEMA_KEY.test(k) || typeof v !== 'string' || !v.trim()) continue
    try { JSON.parse(v); schemas[k] = v.slice(0, 20000) } catch { /* invalid JSON is never served */ }
  }

  const sameAs = (Array.isArray(seo.org_same_as) ? seo.org_same_as : String(seo.org_same_as || '').split(/[\s,]+/))
    .map(u => cleanUrl(u)).filter(Boolean).slice(0, 20)

  const tpl = str(seo.title_template, 120)
  return {
    siteUrl,
    siteName,
    titleTemplate: tpl.includes('%page%') ? tpl : DEFAULT_TITLE_TEMPLATE,
    titleTemplates,
    defaults,
    ogImage: BROKEN_OG_IMAGES.includes(str(seo.og_image, 2000)) ? '' : cleanUrl(seo.og_image, true),
    twitterHandle: /^@?[A-Za-z0-9_]{1,15}$/.test(str(seo.twitter_handle, 20)) ? '@' + str(seo.twitter_handle, 20).replace(/^@/, '') : '',
    twitterCard: seo.twitter_card === 'summary' ? 'summary' : 'summary_large_image',
    indexSite: seo.index_site !== false,
    verification: {
      google: verificationToken(web.google_site_verification) || verificationToken(seo.gsc_verify),
      bing: verificationToken(web.bing_site_verification) || verificationToken(seo.bing_verify),
      yandex: verificationToken(web.yandex_verification) || verificationToken(seo.yandex_verify),
      pinterest: verificationToken(web.pinterest_verification),
      baidu: verificationToken(web.baidu_verification),
    },
    analytics: {
      ga4: analyticsId('ga4', seo.ga_id),
      gtm: analyticsId('gtm', seo.gtm_id),
      metaPixel: analyticsId('metaPixel', seo.fb_pixel),
      hotjar: analyticsId('hotjar', seo.hotjar_id),
      clarity: analyticsId('clarity', seo.clarity_id),
    },
    consent: seo.consent_mode === 'banner' ? 'banner' : 'none',
    organization: {
      name: str(seo.org_name, 120) || siteName,
      legalName: str(seo.org_legal_name, 160) || DEFAULT_LEGAL_NAME,
      logo: cleanUrl(seo.org_logo, true) || cleanUrl(brand.logo_url) || '/brand/logo-mark-512.png',
      sameAs,
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(seo.org_email, 200)) ? str(seo.org_email, 200) : DEFAULT_ORG_EMAIL,
      phone: /^\+?[0-9 ()-]{6,24}$/.test(str(seo.org_phone, 30)) ? str(seo.org_phone, 30) : '',
    },
    schemas,
    customHead: parseCustomHead(str(seo.custom_head, 10000) || str(seo.custom_head_code, 10000)),
    pages: normalizePages(settingsObject(raw.pages)),
    logo: cleanUrl(brand.logo_url) || '',
    favicon: cleanUrl(brand.favicon_url) || smallDataImage(brand.favicon_url),
  }
}

/** Absolute URL for a possibly site-relative asset. */
export function absUrl(siteUrl: string, u: string): string {
  if (!u) return ''
  if (/^https?:\/\//i.test(u)) return u
  return siteUrl.replace(/\/+$/, '') + (u.startsWith('/') ? u : '/' + u)
}

/** Title template for a language. */
export const titleTemplateFor = (c: PublicSeoConfig, lang: SeoLang) => (c.titleTemplates && c.titleTemplates[lang]) || c.titleTemplate

/** `%page% | %site%` → "Pricing | WABEK". */
export function applyTitleTemplate(template: string, page: string, site: string): string {
  if (!page) return site
  return template.replace(/%page%/g, page).replace(/%site%/g, site).trim()
}
