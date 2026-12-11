/**
 * Server-side page fetch for the SEO audit: records redirect hops and timing,
 * caps size and time, and only reaches public hosts (plus localhost while
 * developing, so the audit can run against `next dev`).
 */
import type { NextApiRequest } from 'next'
import { assertPublicUrl } from '@/lib/security'
import { langUrl, type SeoLang } from './config'
import { analyzeHtml, failedResult, type AuditResult } from './audit'

export interface FetchedPage { status: number; headers: Record<string, string>; html: string; finalUrl: string; redirects: number; ms: number; chain: string[] }

const UA = 'Mozilla/5.0 (compatible; WABEK-SEO-Audit/2.0; +https://waabek.com)'

/** localhost is reachable while developing, or with SEO_AUDIT_ALLOW_LOCAL=1 (Doctor run against `next start`). */
function devLocal(u: URL): boolean {
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
  return local && (process.env.NODE_ENV !== 'production' || process.env.SEO_AUDIT_ALLOW_LOCAL === '1')
}

export async function fetchPage(url: string, { timeoutMs = 10000, maxBytes = 3 * 1024 * 1024, maxRedirects = 5, method = 'GET', accept = 'text/html,application/xhtml+xml' } = {}): Promise<FetchedPage> {
  const started = Date.now()
  let current = url
  const chain: string[] = []
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const u = new URL(current)
    if (!devLocal(u)) await assertPublicUrl(current)
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const r = await fetch(current, { method, redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: accept } })
      const loc = r.headers.get('location')
      if (r.status >= 300 && r.status < 400 && loc) { chain.push(`${r.status} ${current}`); current = new URL(loc, current).toString(); continue }
      const chunks: Buffer[] = []
      let size = 0
      const reader = r.body?.getReader()
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          size += value.byteLength
          if (size > maxBytes) { ctrl.abort(); break }
          chunks.push(Buffer.from(value))
        }
      }
      const headers: Record<string, string> = {}
      r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v })
      return { status: r.status, headers, html: method === 'HEAD' ? '' : Buffer.concat(chunks).toString('utf8'), finalUrl: current, redirects: hop, ms: Date.now() - started, chain }
    } finally {
      clearTimeout(timer)
    }
  }
  throw new Error('Too many redirects')
}

/** Origin of the deployment serving this request (for auditing a preview deploy). */
export function requestOrigin(req: NextApiRequest): string {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (process.env.NODE_ENV === 'production' ? 'https' : 'http')
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
  return host ? `${proto}://${host}` : ''
}

export async function fetchRobots(origin: string): Promise<string | null> {
  try {
    const r = await fetchPage(origin.replace(/\/+$/, '') + '/robots.txt', { timeoutMs: 6000, maxBytes: 512 * 1024 })
    return r.status === 200 ? r.html : null
  } catch { return null }
}

export interface AuditTarget { path: string; lang: SeoLang | null }

/** Fetches and audits one page of the site at `origin`. */
export async function auditPage(origin: string, t: AuditTarget, robotsTxt: string | null): Promise<AuditResult & { path: string; lang: SeoLang | null }> {
  const url = langUrl(origin, t.path, t.lang)
  try {
    const p = await fetchPage(url)
    const ok = p.status >= 200 && p.status < 300
    const result = ok
      ? analyzeHtml({ url, expectLang: t.lang || 'ar', status: p.status, finalUrl: p.finalUrl, redirects: p.redirects, ms: p.ms, html: p.html, headers: p.headers, robotsTxt })
      : { ...failedResult(url, p.status), ms: p.ms, redirects: p.redirects, finalUrl: p.finalUrl }
    return { ...result, path: t.path, lang: t.lang }
  } catch (e) {
    console.error('[seo audit] fetch failed:', url, (e as Error).message)
    return { ...failedResult(url), path: t.path, lang: t.lang }
  }
}

/** Runs `fn` over `items` with at most `n` in flight. */
export async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]) }
  })
  await Promise.all(workers)
  return out
}
