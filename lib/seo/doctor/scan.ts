/**
 * SEO Doctor crawl (server: network, no database). Renders every public URL
 * through the app's own server (the deployed origin, or localhost for a local
 * `next start`), then probes robots.txt, sitemap.xml, share images, internal
 * links and first-load scripts, and runs the checks.
 */
import { allDocSlugs, docsHref } from '@/components/docs/lib/manifest'
import { SEO_LANGS, langUrl, type SeoLang } from '../config'
import { SEO_ROUTES } from '../routes'
import { fetchPage, pool } from '../fetch-page'
import { computeScore, countIssues, diffIssues, imageSize, indexable, runChecks, type DoctorSettings, type ImageProbe } from './checks'
import { emptyRecord, extractPage } from './extract'
import type { DoctorIssue, DoctorScan, DoctorTarget, PageRecord } from './types'

/** Every URL the Doctor checks: site pages × languages, blog posts, docs, and probes. */
export function planTargets(): DoctorTarget[] {
  const out: DoctorTarget[] = []
  for (const r of SEO_ROUTES) {
    const langs: readonly SeoLang[] = r.langs && r.langs.length ? r.langs : SEO_LANGS
    for (const l of langs) out.push({ path: r.path, lang: l === 'ar' ? null : l, kind: r.kind })
  }
  for (const slug of [null, ...allDocSlugs()]) {
    out.push({ path: docsHref('ar', slug), lang: null, kind: 'docs', docsLang: 'ar' })
    out.push({ path: docsHref('en', slug), lang: 'en', kind: 'docs', docsLang: 'en' })
  }
  out.push(
    { path: '/seo-doctor-check-not-found', lang: null, kind: 'probe', probe: 'not_found' },
    { path: '/pricing/', lang: null, kind: 'probe', probe: 'trailing_slash' },
    { path: '/admin', lang: null, kind: 'probe', probe: 'private' },
    { path: '/auth/login', lang: null, kind: 'probe', probe: 'private' },
  )
  return out
}

/** Paths whose head reads the admin page overrides (withSeo pages: marketing pages and blog posts). */
export const isOverridable = (path: string) => SEO_ROUTES.some(r => r.path === path)

export function knownPaths(): string[] {
  return [...SEO_ROUTES.map(r => r.path), ...[null, ...allDocSlugs()].flatMap(s => [docsHref('ar', s), docsHref('en', s)])]
}

const targetUrl = (origin: string, t: DoctorTarget) => (t.kind === 'docs' || t.kind === 'probe' ? origin.replace(/\/+$/, '') + t.path : langUrl(origin, t.path, t.lang))

export async function crawlOne(origin: string, t: DoctorTarget): Promise<PageRecord> {
  const url = targetUrl(origin, t)
  try {
    const p = await fetchPage(url, { timeoutMs: 12000, maxBytes: 4 * 1024 * 1024 })
    const finalUrl = p.finalUrl
    return extractPage(t, { url, status: p.status, finalUrl, chain: p.chain, ms: p.ms, html: p.status < 400 || t.kind === 'probe' ? p.html : '', headers: p.headers })
  } catch (e) {
    return emptyRecord(t, { url, error: (e as Error).message || 'fetch failed' })
  }
}

export async function crawlTargets(origin: string, targets: DoctorTarget[], deadline: number, concurrency = 6): Promise<PageRecord[]> {
  const out: PageRecord[] = []
  let i = 0
  const workers = Array.from({ length: Math.min(concurrency, targets.length) }, async () => {
    while (i < targets.length && Date.now() < deadline) {
      const t = targets[i++]
      out.push(await crawlOne(origin, t))
    }
  })
  await Promise.all(workers)
  return out
}

/** Same host as the site → fetch it from the origin being scanned (a local build checks its own files). */
function toOrigin(url: string, siteUrl: string, origin: string): string {
  try {
    const u = new URL(url)
    const s = new URL(siteUrl)
    if (u.host.replace(/^www\./, '') === s.host.replace(/^www\./, '')) return origin.replace(/\/+$/, '') + u.pathname + u.search
  } catch { /* relative or bad */ }
  return url
}

async function probeImage(url: string): Promise<ImageProbe> {
  try {
    // HEAD through fetchPage (public-host check on every redirect hop), then the bytes from the final URL.
    let head = await fetchPage(url, { timeoutMs: 10000, method: 'HEAD', accept: 'image/*' })
    if (head.status === 405 || head.status === 501) head = await fetchPage(url, { timeoutMs: 10000, maxBytes: 64 * 1024, accept: 'image/*' })
    if (head.status !== 200) return { status: head.status, type: head.headers['content-type'] || '', bytes: 0 }
    const r = await fetch(head.finalUrl, { headers: { Accept: 'image/*' }, redirect: 'error' })
    const buf = new Uint8Array(await r.arrayBuffer())
    const size = imageSize(buf.slice(0, 256 * 1024))
    return { status: r.status, type: r.headers.get('content-type') || head.headers['content-type'] || '', bytes: buf.byteLength, ...(size || {}) }
  } catch (e) {
    return { status: 0, type: '', bytes: 0, error: (e as Error).message }
  }
}

export interface SiteProbes {
  robotsTxt: string | null
  sitemapXml: string | null
  sitemapStatus: number
  images: Record<string, ImageProbe>
  linkStatus: Record<string, number>
  scriptKB: Record<string, number>
}

export async function probeSite(origin: string, siteUrl: string, pages: PageRecord[], deadline: number): Promise<SiteProbes> {
  const base = origin.replace(/\/+$/, '')
  const [robots, sitemap] = await Promise.all([
    fetchPage(base + '/robots.txt', { timeoutMs: 8000, accept: 'text/plain' }).catch(() => null),
    fetchPage(base + '/sitemap.xml', { timeoutMs: 15000, maxBytes: 8 * 1024 * 1024, accept: 'application/xml' }).catch(() => null),
  ])

  const imageUrls = Array.from(new Set(pages.filter(indexable).map(p => p.og['og:image']).filter(Boolean))).slice(0, 40)
  const images: Record<string, ImageProbe> = {}
  await pool(imageUrls, 4, async u => { if (Date.now() < deadline) images[u] = await probeImage(toOrigin(u, siteUrl, origin)) })

  // Internal links that are not crawled pages: one request each (capped).
  const crawled = new Set(pages.map(p => p.path + (p.lang && p.lang !== 'ar' && p.kind !== 'docs' ? `?lang=${p.lang}` : '')))
  const crawledPaths = new Set(pages.map(p => p.path))
  const links = Array.from(new Set(pages.filter(indexable).flatMap(p => p.links)))
    .filter(l => !crawled.has(l) && !crawledPaths.has(l.split('?')[0]) && !/^\/(api|_next)\//.test(l))
    .slice(0, 80)
  const linkStatus: Record<string, number> = {}
  await pool(links, 6, async l => {
    if (Date.now() > deadline) return
    try { linkStatus[l] = (await fetchPage(base + l, { timeoutMs: 8000, maxBytes: 64 * 1024 })).status } catch { /* unknown */ }
  })

  const scripts = Array.from(new Set(pages.flatMap(p => p.scripts))).slice(0, 120)
  const scriptKB: Record<string, number> = {}
  await pool(scripts, 8, async src => {
    if (Date.now() > deadline) return
    try {
      const r = await fetch(base + src, { method: 'GET' })
      const n = Number(r.headers.get('content-length')) || (await r.arrayBuffer()).byteLength
      scriptKB[src] = Math.round(n / 1024)
    } catch { /* unknown */ }
  })

  return {
    robotsTxt: robots && robots.status === 200 ? robots.html : null,
    sitemapXml: sitemap && sitemap.status === 200 ? sitemap.html : null,
    sitemapStatus: sitemap?.status || 0,
    images,
    linkStatus,
    scriptKB,
  }
}

export interface FinishInput {
  id: string
  trigger: DoctorScan['trigger']
  origin: string
  siteUrl: string
  startedAt: string
  pages: PageRecord[]
  probes: SiteProbes
  settings: DoctorSettings
  gscConnected?: boolean
  previous?: { issues: DoctorIssue[] } | null
  partial?: boolean
}

export function finishScan(i: FinishInput): DoctorScan {
  const issues = runChecks({
    siteUrl: i.siteUrl, pages: i.pages, ...i.probes, settings: i.settings, gscConnected: i.gscConnected,
    overridable: isOverridable, knownPaths: knownPaths(),
  })
  const order = { error: 0, warning: 1, notice: 2 }
  issues.sort((a, b) => order[a.severity] - order[b.severity] || a.check.localeCompare(b.check) || a.page.localeCompare(b.page))
  const pageCount = i.pages.filter(p => p.kind !== 'probe').length
  const { opened, closed } = diffIssues(i.previous?.issues, issues)
  return {
    id: i.id, startedAt: i.startedAt, finishedAt: new Date().toISOString(), trigger: i.trigger, origin: i.origin,
    score: computeScore(issues, pageCount), counts: countIssues(issues, pageCount), issues, opened, closed,
    ...(i.partial ? { partial: true } : {}),
    pages: i.pages.filter(p => p.kind !== 'probe').map(p => ({
      path: p.path, lang: p.kind === 'docs' ? p.docsLang || 'ar' : p.lang || 'ar', kind: p.kind, status: p.status,
      title: p.title.slice(0, 200), description: p.description.slice(0, 320), h1: (p.h1[0] || '').slice(0, 200),
    })),
  }
}
