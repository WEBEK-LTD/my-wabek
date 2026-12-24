import { NextResponse, type NextRequest } from 'next/server'
import { matchRedirect, type RedirectRule } from '@/lib/seo/redirects'

/**
 * Applies the redirects managed in /admin/seo (301/302/307/308, exact or
 * `/prefix/*` rules), the www / https canonical-host settings and the "Index site" switch.
 *
 * The rules come from GET /api/seo/redirects (public, CDN-cached) and are kept
 * in memory for a minute per edge instance. If they cannot be loaded the
 * request simply continues: redirects never block the site.
 */

interface Rules {
  redirects: RedirectRule[]
  canonicalHost: string
  redirectWww: boolean
  forceHttps: boolean
  /** "Index site" is off: every public page of the site itself is kept out of search engines. */
  noindex?: boolean
}

const TTL_MS = 60_000
const ERROR_TTL_MS = 20_000
let cache: { at: number; ttl: number; value: Rules | null } | null = null
let inflight: Promise<Rules | null> | null = null

async function loadRules(origin: string): Promise<Rules | null> {
  if (cache && Date.now() - cache.at < cache.ttl) return cache.value
  if (inflight) return inflight
  inflight = (async () => {
    let value: Rules | null = null
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 1500)
      const r = await fetch(origin + '/api/seo/redirects', { signal: ctrl.signal, headers: { accept: 'application/json' } })
      clearTimeout(timer)
      if (r.ok) value = (await r.json()) as Rules
    } catch { /* keep serving without rules */ }
    cache = { at: Date.now(), ttl: value ? TTL_MS : ERROR_TTL_MS, value }
    return value
  })().finally(() => { inflight = null })
  return inflight
}

export async function middleware(req: NextRequest) {
  const url = req.nextUrl
  const rules = await loadRules(url.origin)
  if (!rules) return NextResponse.next()

  // Canonical host: www ↔ apex and http → https, only for the configured domain.
  const host = (req.headers.get('host') || url.host).toLowerCase()
  const proto = (req.headers.get('x-forwarded-proto') || url.protocol.replace(':', '')).split(',')[0].trim()
  const canonical = (rules.canonicalHost || '').toLowerCase()
  if (canonical && host !== canonical) {
    const bare = (h: string) => h.replace(/^www\./, '')
    if (rules.redirectWww && bare(host) === bare(canonical)) {
      return NextResponse.redirect(`https://${canonical}${url.pathname}${url.search}`, 301)
    }
  } else if (canonical && rules.forceHttps && proto === 'http') {
    return NextResponse.redirect(`https://${canonical}${url.pathname}${url.search}`, 301)
  }

  const hit = matchRedirect(rules.redirects || [], url.pathname, url.search)
  if (!hit) {
    const res = NextResponse.next()
    // Also covers the pages that were built once (the docs). Customers' own pages have their own switch.
    if (rules.noindex && !/^\/(p|bio)\//.test(url.pathname)) res.headers.set('X-Robots-Tag', 'noindex, follow')
    return res
  }
  const dest = hit.to.startsWith('/') ? new URL(hit.to, url.origin) : new URL(hit.to)
  return NextResponse.redirect(dest, hit.status)
}

export const config = {
  // Public pages only: not the app shells, API, Next assets or files served from /public.
  matcher: ['/((?!api/|_next/|dashboard|admin|brand/|downloads/|og/|favicon|site\\.webmanifest|sw\\.js|robots\\.txt|sitemap\\.xml).*)'],
}
