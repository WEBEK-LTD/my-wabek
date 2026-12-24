/**
 * Turns a fetched HTML page into the compact PageRecord the Doctor checks
 * (pure: no network).
 */
import { decodeEntities, parseAttrs } from '../audit'
import { validateJsonLd } from './jsonld'
import type { DoctorTarget, PageRecord } from './types'

const tags = (html: string, name: string) => (html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) || []).map(parseAttrs)
const text = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

export interface FetchInfo {
  url: string
  status: number
  finalUrl: string
  chain: string[]
  ms: number
  html: string
  headers: Record<string, string>
  error?: string
}

const MAX_LINKS = 250

export function emptyRecord(t: DoctorTarget, f: Partial<FetchInfo> & { url: string }): PageRecord {
  return {
    ...t, url: f.url, status: f.status || 0, finalUrl: f.finalUrl || f.url, chain: f.chain || [], ms: f.ms || 0, htmlKB: 0,
    ...(f.error ? { error: f.error } : {}),
    title: '', description: '', h1: [], canonical: '', robotsMeta: '', xRobotsTag: f.headers?.['x-robots-tag'] || '', htmlLang: '', htmlDir: '',
    hreflang: [], og: {}, twitter: {}, jsonLd: { types: [], problems: [] }, jsonLdParseErrors: 0,
    images: 0, imgNoAlt: 0, imgNoSize: 0, links: [], scripts: [], wordCount: 0, hasViewport: false,
  }
}

export function extractPage(t: DoctorTarget, f: FetchInfo): PageRecord {
  const rec = emptyRecord(t, f)
  const html = f.html || ''
  if (!html) return rec
  rec.htmlKB = Math.round(Buffer.byteLength(html, 'utf8') / 1024)

  const headEnd = html.search(/<\/head>/i)
  const head = headEnd > 0 ? html.slice(0, headEnd) : html
  const bodyStart = html.search(/<body\b/i)
  const body = bodyStart >= 0 ? html.slice(bodyStart) : html

  const titleM = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)
  rec.title = titleM ? text(titleM[1]) : ''
  const metas = tags(head, 'meta')
  const links = tags(head, 'link')
  const metaName = (n: string) => metas.find(m => (m.name || '').toLowerCase() === n)?.content || ''
  rec.description = metaName('description').trim()
  rec.robotsMeta = [metaName('robots'), metaName('googlebot')].filter(Boolean).join(', ')
  rec.hasViewport = !!metaName('viewport')
  for (const m of metas) {
    const p = (m.property || '').toLowerCase()
    const n = (m.name || '').toLowerCase()
    if (p.startsWith('og:') && !(p in rec.og)) rec.og[p] = m.content || ''
    if (n.startsWith('twitter:') && !(n in rec.twitter)) rec.twitter[n] = m.content || ''
  }
  rec.canonical = links.find(l => (l.rel || '').toLowerCase() === 'canonical')?.href || ''
  rec.hreflang = links.filter(l => (l.rel || '').toLowerCase() === 'alternate' && l.hreflang).map(l => ({ lang: l.hreflang, href: l.href || '' }))
  const htmlTag = html.match(/<html\b[^>]*>/i)?.[0]
  if (htmlTag) { const a = parseAttrs(htmlTag); rec.htmlLang = a.lang || ''; rec.htmlDir = a.dir || '' }

  rec.h1 = (body.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi) || []).map(text).filter(Boolean)
  const imgs = tags(body, 'img')
  rec.images = imgs.length
  // Decorative images use alt=""; only a missing attribute is a problem. Tracking pixels (1×1) are skipped.
  const real = imgs.filter(i => !(i.width === '1' && i.height === '1'))
  rec.imgNoAlt = real.filter(i => !('alt' in i)).length
  rec.imgNoSize = real.filter(i => !(i.width && i.height) && !/\b(fill|object-)/.test(i.class || '') && !/width|height|aspect-ratio/.test(i.style || '')).length

  let host = ''
  try { host = new URL(f.finalUrl || f.url).host } catch { /* relative */ }
  const internal = new Set<string>()
  for (const a of tags(body, 'a')) {
    const href = (a.href || '').trim()
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript|sms|whatsapp):/i.test(href)) continue
    try {
      const u = new URL(href, f.finalUrl || f.url)
      if (u.host !== host || !/^https?:$/.test(u.protocol)) continue
      // Cloudflare's own endpoints (rewritten e-mail links, challenges) are not pages of the site.
      if (u.pathname.startsWith('/cdn-cgi/')) continue
      internal.add(u.pathname + u.search)
      if (internal.size >= MAX_LINKS) break
    } catch { /* bad href */ }
  }
  rec.links = Array.from(internal)

  rec.scripts = Array.from(new Set(tags(html, 'script')
    // Old-browser polyfills: modern browsers and search engines never download them.
    .filter(s => !('nomodule' in s))
    .map(s => s.src || '').filter(src => /^\/_next\/static\//.test(src))))

  const types: string[] = []
  const problems: string[] = []
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const r = validateJsonLd(JSON.parse(m[1]))
      types.push(...r.types)
      problems.push(...r.problems)
    } catch { rec.jsonLdParseErrors++ }
  }
  rec.jsonLd = { types: Array.from(new Set(types)), problems: Array.from(new Set(problems)).slice(0, 20) }

  const visible = text(body.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ').replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' '))
  rec.wordCount = visible ? visible.split(/\s+/).filter(w => w.length > 1).length : 0
  return rec
}
