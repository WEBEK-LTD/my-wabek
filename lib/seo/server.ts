/**
 * Server-only SEO helpers: loads the SEO settings from system_settings with a
 * short in-memory cache and a timeout (public pages must render even when the
 * database is slow or unreachable), and the getServerSideProps factory used
 * by the public pages.
 */
import type { GetServerSideProps, GetServerSidePropsContext } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { blogListProps, blogPostProps, findPost } from '../blog-server'
import { PAGE_META } from './page-meta'
import {
  DEFAULT_SEO_LANG, normalizeSeoConfig, queryLang,
  type PublicSeoConfig, type SeoLang,
} from './config'

/** Cookie mirror of the visitor's language (lib/i18n LANG_COOKIE; not imported to keep the dictionaries out). */
const LANG_COOKIE = 'wabek_lang'

function cookieLang(header: string | undefined): SeoLang | null {
  const m = (header || '').match(/(?:^|;\s*)wabek_lang=([a-z]{2})(?:;|$)/)
  return m ? queryLang(m[1]) : null
}
import { normalizeRedirects, type RedirectRule } from './redirects'
import { resolvePlanLimits } from '@/lib/plan-limits'

export const SEO_SETTING_KEYS = ['seo_settings', 'webmaster_settings', 'brand_settings', 'seo_pages', 'seo_redirects', 'push_settings'] as const

const TTL_MS = 60_000
const ERROR_TTL_MS = 10_000
const TIMEOUT_MS = 2500

interface Loaded { config: PublicSeoConfig; redirects: RedirectRule[]; raw: Record<string, unknown> }
let cache: { at: number; ttl: number; value: Loaded } | null = null
let inflight: Promise<Loaded> | null = null

function withTimeout<T>(p: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms)
    Promise.resolve(p).then(v => { clearTimeout(t); resolve(v) }, e => { clearTimeout(t); reject(e) })
  })
}

async function fetchRaw(): Promise<{ map: Record<string, unknown>; ok: boolean }> {
  try {
    const { data, error } = await withTimeout(
      supabaseAdmin().from('system_settings').select('key, value').in('key', [...SEO_SETTING_KEYS]),
      TIMEOUT_MS,
    )
    if (error) throw new Error(error.message)
    return { map: Object.fromEntries((data || []).map((r: { key: string; value: unknown }) => [r.key, r.value])), ok: true }
  } catch (e) {
    console.error('[seo] settings load failed, using defaults:', (e as Error).message)
    return { map: {}, ok: false }
  }
}

/** Normalised public SEO settings + redirect rules (cached ~60s per server instance). */
export async function loadSeo(): Promise<Loaded> {
  const now = Date.now()
  if (cache && now - cache.at < cache.ttl) return cache.value
  if (inflight) return inflight
  inflight = (async () => {
    const { map, ok } = await fetchRaw()
    const value: Loaded = {
      config: normalizeSeoConfig({ seo: map.seo_settings, webmaster: map.webmaster_settings, brand: map.brand_settings, pages: map.seo_pages }, process.env.NEXT_PUBLIC_APP_URL),
      redirects: normalizeRedirects(map.seo_redirects),
      raw: map,
    }
    cache = { at: Date.now(), ttl: ok ? TTL_MS : ERROR_TTL_MS, value }
    return value
  })().finally(() => { inflight = null })
  return inflight
}

export const loadSeoConfig = async () => (await loadSeo()).config

/** Drop the cache after an admin save (this instance; others expire within a minute). */
export function invalidateSeoCache() { cache = null }

/* ── Public plans for the pricing JSON-LD and server-rendered price cards ── */

const PLAN_FIELDS = ['id', 'code', 'name', 'description', 'price_monthly', 'price_yearly', 'currency', 'features', 'is_active', 'is_popular', 'sort_order', 'trial_days']
let plansCache: { at: number; value: Record<string, unknown>[] } | null = null

/** Active plans (public fields only), or null when the database could not be read. */
export async function loadPublicPlans(): Promise<Record<string, unknown>[] | null> {
  if (plansCache && Date.now() - plansCache.at < TTL_MS) return plansCache.value
  try {
    const { data, error } = await withTimeout(
      supabaseAdmin().from('plans').select('*').eq('is_active', true).order('sort_order'),
      TIMEOUT_MS,
    )
    if (error) throw new Error(error.message)
    const value = (data || []).map((row: Record<string, unknown>) => {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(row)) if (PLAN_FIELDS.includes(k) || k.startsWith('max_') || k.startsWith('allow_')) out[k] = v
      return resolvePlanLimits(out)
    })
    plansCache = { at: Date.now(), value }
    return value
  } catch (e) {
    console.error('[seo] plans load failed:', (e as Error).message)
    return null
  }
}

/* ── getServerSideProps for public pages ── */

/** Props every public page receives under `__seo` (read by _app). */
export interface SeoPageProps {
  config: PublicSeoConfig
  /** Language the page is server-rendered in (`?lang=`, else the visitor's saved language cookie, else Arabic). */
  lang: SeoLang
  /** Language named by `?lang=`, null on the bare URL. */
  urlLang: SeoLang | null
  /** Pricing/home: active plans (empty → the page's fallback catalogue; null → load them in the browser). */
  plans?: Record<string, unknown>[] | null
}

/** Only the current page's override travels to the browser. */
function configFor(config: PublicSeoConfig, path: string): PublicSeoConfig {
  const page = config.pages[path]
  const defaults = PAGE_META[path]
  return { ...config, pages: page ? { [path]: page } : {}, ...(defaults ? { pageDefaults: { [path]: defaults } } : {}) }
}

export interface WithSeoOptions {
  plans?: boolean
  /** /blog: props `posts` (BlogListProps). */
  blogList?: boolean
  /** /blog/[slug]: props BlogPostProps; 404 for unknown slugs. */
  blogPost?: boolean
}

export function withSeo(opts: WithSeoOptions = {}): GetServerSideProps {
  return async (ctx: GetServerSidePropsContext) => {
    const path = (ctx.resolvedUrl || '/').split('?')[0] || '/'
    const post = opts.blogPost ? findPost(ctx.params?.slug) : undefined
    if (opts.blogPost && !post) return { notFound: true }
    const urlLang = queryLang(ctx.query.lang)
    // Bare URL: render in the visitor's saved language (cookie) so the page is not hidden
    // while the client switches from the default language (see LANG_INIT_SCRIPT).
    const savedLang = urlLang ? null : cookieLang(ctx.req.headers.cookie)
    const personal = !!savedLang && savedLang !== DEFAULT_SEO_LANG
    const [{ config }, plans] = await Promise.all([loadSeo(), opts.plans ? loadPublicPlans() : Promise.resolve(null)])

    if (personal) {
      // Rendered for this visitor's language: never stored in a shared cache.
      ctx.res.setHeader('Cache-Control', 'private, no-store')
      ctx.res.setHeader('Netlify-CDN-Cache-Control', 'no-store')
    } else {
      // HTML depends only on the URL (path + ?lang), so the CDN may cache it briefly.
      ctx.res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
      ctx.res.setHeader('Netlify-CDN-Cache-Control', 'public, durable, s-maxage=60, stale-while-revalidate=86400')
    }
    ctx.res.setHeader('Netlify-Vary', `query=lang,cookie=${LANG_COOKIE}`)

    const seo: SeoPageProps = {
      config: configFor(config, path),
      lang: urlLang || savedLang || DEFAULT_SEO_LANG,
      urlLang,
      ...(opts.plans ? { plans } : {}),
    }
    return { props: { __seo: seo, ...(opts.blogList ? blogListProps() : {}), ...(post ? blogPostProps(post, seo.lang) : {}) } }
  }
}
