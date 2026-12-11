/**
 * Redirect rules managed in /admin/seo (system_settings key `seo_redirects`)
 * and applied at runtime by middleware.ts. Imports only pure modules
 * because it is bundled into the edge middleware (settings-repair.ts is pure too).
 */

import { settingsArray } from './settings-repair'

export type RedirectStatus = 301 | 302 | 307 | 308

export interface RedirectRule {
  from: string
  to: string
  status: RedirectStatus
  active: boolean
}

const STATUSES: RedirectStatus[] = [301, 302, 307, 308]
/** Sources that must never be redirected (app, API, assets, SEO files). */
const PROTECTED = /^\/(dashboard|admin|api|auth|_next|brand|downloads)(\/|$)|^\/(sitemap\.xml|robots\.txt|sw\.js|favicon\.svg)$/

export const MAX_REDIRECTS = 500

/** Normalises a source path: leading slash, no query/hash, no trailing slash (except "/"), optional trailing `*`. */
export function cleanSource(v: unknown): string {
  if (typeof v !== 'string') return ''
  let s = v.trim()
  if (/^https?:\/\//i.test(s)) { try { s = new URL(s).pathname } catch { return '' } }
  s = s.split(/[?#]/)[0]
  if (!s.startsWith('/') || s.startsWith('//') || s.length > 300) return ''
  const wildcard = s.endsWith('*')
  if (wildcard) s = s.slice(0, -1)
  if (s.length > 1) s = s.replace(/\/+$/, '')
  if (!/^\/[A-Za-z0-9\-._~/%@+]*$/.test(s)) return ''
  if (PROTECTED.test(s)) return ''
  return wildcard ? (s === '/' ? '/*' : s + '/*') : s
}

/** Destination: a site path (may keep query/hash) or an absolute http(s) URL. */
export function cleanDestination(v: unknown): string {
  if (typeof v !== 'string') return ''
  const s = v.trim()
  if (!s || s.length > 1000) return ''
  if (s.startsWith('/') && !s.startsWith('//')) return /^[^\s<>"']+$/.test(s) ? s : ''
  try {
    const u = new URL(s)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : ''
  } catch { return '' }
}

export function normalizeRedirect(v: unknown): RedirectRule | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const from = cleanSource(r.from)
  const to = cleanDestination(r.to)
  if (!from || !to) return null
  const n = Number(r.status ?? r.type)
  const status = (STATUSES.includes(n as RedirectStatus) ? n : 301) as RedirectStatus
  // A rule pointing at itself would loop.
  if (!from.endsWith('*') && to.split(/[?#]/)[0].replace(/\/+$/, '') === from) return null
  return { from, to, status, active: r.active !== false }
}

export function normalizeRedirects(raw: unknown): RedirectRule[] {
  // Stored as JSON text by older saves: parse it instead of dropping every rule.
  const v = settingsArray(raw)
  const seen = new Set<string>()
  const out: RedirectRule[] = []
  for (const raw of v) {
    const r = normalizeRedirect(raw)
    if (!r || seen.has(r.from)) continue
    seen.add(r.from)
    out.push(r)
    if (out.length >= MAX_REDIRECTS) break
  }
  return out
}

/**
 * Finds the rule for a request path. Exact rules win over wildcards; the
 * longest wildcard prefix wins. `/old/*` → `/new/:splat` keeps the rest of
 * the path. Returns the destination (with the request query kept when the
 * destination has none) or null.
 */
export function matchRedirect(rules: RedirectRule[], pathname: string, search = ''): { to: string; status: RedirectStatus } | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  let hit: RedirectRule | undefined
  let splat = ''
  for (const r of rules) {
    if (!r.active) continue
    if (r.from === path) { hit = r; splat = ''; break }
  }
  if (!hit) {
    let best = -1
    for (const r of rules) {
      if (!r.active || !r.from.endsWith('/*')) continue
      const prefix = r.from.slice(0, -2)
      if ((path === prefix || path.startsWith(prefix + '/') || prefix === '') && prefix.length > best) {
        best = prefix.length
        hit = r
        splat = path.slice(prefix.length).replace(/^\//, '')
      }
    }
  }
  if (!hit) return null
  let to = hit.to.replace(':splat', splat)
  if (search && !to.includes('?')) {
    const hash = to.indexOf('#')
    to = hash >= 0 ? to.slice(0, hash) + search + to.slice(hash) : to + search
  }
  return { to, status: hit.status }
}

/** Chains, loops and duplicate sources in a rule list (admin warnings). */
export function redirectIssues(rules: RedirectRule[]): { chains: string[]; loops: string[] } {
  const byFrom = new Map(rules.filter(r => r.active && !r.from.endsWith('*')).map(r => [r.from, r]))
  const chains: string[] = []
  const loops: string[] = []
  for (const r of byFrom.values()) {
    const seen = new Set([r.from])
    const path = [r.from, r.to]
    let cur = byFrom.get(r.to.split(/[?#]/)[0])
    let loop = false
    while (cur && path.length < 12) {
      if (seen.has(cur.from)) { loop = true; break }
      seen.add(cur.from)
      path.push(cur.to)
      cur = byFrom.get(cur.to.split(/[?#]/)[0])
    }
    if (loop) loops.push(path.join(' → '))
    else if (path.length > 2) chains.push(path.join(' → '))
  }
  return { chains, loops }
}
