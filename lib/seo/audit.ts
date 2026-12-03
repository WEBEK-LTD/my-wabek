/**
 * SEO audit of a rendered page (pure: the HTML is fetched by the caller).
 * Used by /api/admin/seo-audit and /api/admin/seo-analyze.
 *
 * Issues are returned as codes + params; the admin UI translates them
 * (locales/admin/seo/audit.ts) and `issueText` gives English for AI prompts.
 */

export type IssueSeverity = 'error' | 'warning' | 'notice'
export interface AuditIssue { code: string; severity: IssueSeverity; params?: Record<string, string | number> }

export interface AuditInput {
  url: string
  /** Language the URL should be in (hreflang / <html lang> checks). */
  expectLang?: string | null
  status: number
  finalUrl?: string
  redirects?: number
  ms?: number
  html: string
  headers?: Record<string, string>
  /** robots.txt of the site, when it could be fetched. */
  robotsTxt?: string | null
}

export interface AuditResult {
  url: string
  finalUrl: string
  status: number
  redirects: number
  ms: number
  sizeKB: number
  title: string
  titleLen: number
  description: string
  metaLen: number
  h1: string[]
  h1Count: number
  h2Count: number
  canonical: string
  canonicalSelf: boolean
  robotsMeta: string
  xRobotsTag: string
  noindex: boolean
  blockedByRobots: boolean
  htmlLang: string
  hreflang: { lang: string; href: string }[]
  og: Record<string, string>
  twitterCard: string
  jsonLdTypes: string[]
  jsonLdErrors: number
  images: number
  imgWithoutAlt: number
  wordCount: number
  internalLinks: number
  externalLinks: number
  hasViewport: boolean
  hasCanonical: boolean
  hasOgImage: boolean
  hasStructuredData: boolean
  /** HTTP 200, not noindex, not blocked, canonical points to itself. */
  indexed: boolean
  score: number
  /** Sub-scores 0–100 (title, meta description, h1, speed, mobile). */
  meta: number
  h1Score: number
  titleScore: number
  speed: number
  mobile: number
  issues: AuditIssue[]
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** Attributes of one start tag (`<meta a="b" c='d' e=f>`), lower-cased names, decoded values. */
export function parseAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  const body = tag.replace(/^<[a-zA-Z0-9]+/, '').replace(/\/?>$/, '')
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(body))) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
  return out
}

const tags = (html: string, name: string) => (html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) || []).map(parseAttrs)
const text = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

/** robots.txt check for the `*` group (longest match wins, Allow wins ties). */
export function robotsAllows(robotsTxt: string, path: string, agent = '*'): boolean {
  const lines = robotsTxt.replace(/\r/g, '').split('\n').map(l => l.replace(/#.*/, '').trim()).filter(Boolean)
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = []
  let cur: (typeof groups)[number] | null = null
  let lastWasAgent = false
  for (const line of lines) {
    const i = line.indexOf(':')
    if (i < 0) continue
    const key = line.slice(0, i).trim().toLowerCase()
    const val = line.slice(i + 1).trim()
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur) }
      cur.agents.push(val.toLowerCase())
      lastWasAgent = true
      continue
    }
    lastWasAgent = false
    if (!cur) continue
    if (key === 'allow' || key === 'disallow') cur.rules.push({ allow: key === 'allow', pattern: val })
  }
  const group = groups.find(g => g.agents.includes(agent.toLowerCase())) || groups.find(g => g.agents.includes('*'))
  if (!group) return true
  let best: { allow: boolean; len: number } | null = null
  for (const r of group.rules) {
    if (!r.pattern) continue // "Disallow:" (empty) allows everything
    const re = new RegExp('^' + r.pattern.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$|\$$/, '$'))
    if (!re.test(path)) continue
    const len = r.pattern.length
    if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len }
  }
  return best ? best.allow : true
}

const normUrl = (u: string) => {
  try {
    const x = new URL(u)
    x.hash = ''
    return x.origin + (x.pathname.replace(/\/+$/, '') || '/') + x.search
  } catch { return u }
}

export function analyzeHtml(input: AuditInput): AuditResult {
  const { html, url } = input
  const finalUrl = input.finalUrl || url
  const headEnd = html.search(/<\/head>/i)
  const head = headEnd > 0 ? html.slice(0, headEnd) : html
  const bodyStart = html.search(/<body\b/i)
  const body = bodyStart >= 0 ? html.slice(bodyStart) : html
  const issues: AuditIssue[] = []
  const add = (code: string, severity: IssueSeverity, params?: AuditIssue['params']) => issues.push({ code, severity, params })

  const titleM = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)
  const title = titleM ? text(titleM[1]) : ''
  const metas = tags(head, 'meta')
  const links = tags(head, 'link')
  const metaName = (n: string) => metas.find(m => (m.name || '').toLowerCase() === n)?.content || ''
  const metaProp = (p: string) => metas.find(m => (m.property || '').toLowerCase() === p)?.content || ''
  const description = metaName('description').trim()
  const canonical = links.find(l => (l.rel || '').toLowerCase() === 'canonical')?.href || ''
  const hreflang = links.filter(l => (l.rel || '').toLowerCase() === 'alternate' && l.hreflang).map(l => ({ lang: l.hreflang, href: l.href || '' }))
  const robotsMeta = [metaName('robots'), metaName('googlebot')].filter(Boolean).join(', ')
  const xRobotsTag = input.headers?.['x-robots-tag'] || ''
  const htmlLang = (html.match(/<html\b[^>]*>/i)?.[0] && parseAttrs(html.match(/<html\b[^>]*>/i)![0]).lang) || ''
  const hasViewport = !!metaName('viewport')
  const og: Record<string, string> = {}
  for (const k of ['og:title', 'og:description', 'og:image', 'og:url', 'og:type', 'og:locale']) { const v = metaProp(k); if (v) og[k] = v }
  const twitterCard = metaName('twitter:card')

  const h1 = (body.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi) || []).map(text).filter(Boolean)
  const h2Count = (body.match(/<h2\b/gi) || []).length
  const imgs = tags(body, 'img')
  const imgWithoutAlt = imgs.filter(i => !('alt' in i)).length

  const jsonLdTypes: string[] = []
  let jsonLdErrors = 0
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1])
      const items = Array.isArray(j) ? j : j && Array.isArray(j['@graph']) ? j['@graph'] : [j]
      for (const it of items) if (it && it['@type']) jsonLdTypes.push(...(Array.isArray(it['@type']) ? it['@type'] : [it['@type']]))
    } catch { jsonLdErrors++ }
  }

  let host = ''
  try { host = new URL(finalUrl).host } catch { /* relative */ }
  let internalLinks = 0
  let externalLinks = 0
  for (const a of tags(body, 'a')) {
    const href = a.href || ''
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) continue
    if (href.startsWith('/') && !href.startsWith('//')) internalLinks++
    else { try { if (new URL(href, finalUrl).host === host) internalLinks++; else externalLinks++ } catch { /* bad href */ } }
  }
  const visible = text(body.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ').replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' '))
  const wordCount = visible ? visible.split(/\s+/).filter(w => w.length > 1).length : 0

  const noindex = /noindex|none/i.test(robotsMeta) || /noindex|none/i.test(xRobotsTag)
  let path = '/'
  try { const u = new URL(finalUrl); path = u.pathname + u.search } catch { /* keep / */ }
  const blockedByRobots = input.robotsTxt ? !robotsAllows(input.robotsTxt, path) : false
  const canonicalAbs = canonical ? (() => { try { return new URL(canonical, finalUrl).toString() } catch { return canonical } })() : ''
  const canonicalSelf = !!canonicalAbs && normUrl(canonicalAbs) === normUrl(finalUrl)
  const sizeKB = Math.round(Buffer.byteLength(html, 'utf8') / 1024)
  const ms = input.ms || 0
  const redirects = input.redirects || 0

  // ── Issues ──
  if (input.status < 200 || input.status >= 300) add('httpStatus', 'error', { status: input.status })
  if (redirects > 0) add('redirected', 'notice', { n: redirects })
  if (!title) add('titleMissing', 'error')
  else if (title.length < 25) add('titleShort', 'warning', { n: title.length })
  else if (title.length > 65) add('titleLong', 'warning', { n: title.length })
  if (!description) add('descMissing', 'error')
  else if (description.length < 70) add('descShort', 'warning', { n: description.length })
  else if (description.length > 170) add('descLong', 'notice', { n: description.length })
  if (h1.length === 0) add('h1Missing', 'error')
  else if (h1.length > 1) add('h1Multiple', 'warning', { n: h1.length })
  if (h2Count === 0) add('noH2', 'notice')
  if (!canonical) add('canonicalMissing', 'warning')
  else if (!canonicalSelf) add('canonicalOther', 'notice', { url: canonicalAbs })
  if (/noindex|none/i.test(robotsMeta)) add('noindex', 'error')
  if (/noindex|none/i.test(xRobotsTag)) add('xRobotsNoindex', 'error')
  if (blockedByRobots) add('blockedRobots', 'error')
  if (!noindex) {
    if (!hreflang.length) add('hreflangMissing', 'warning')
    else {
      if (!hreflang.some(h => h.lang.toLowerCase() === 'x-default')) add('xDefaultMissing', 'notice')
      const selfListed = hreflang.some(h => normUrl(new URL(h.href, finalUrl).toString()) === normUrl(finalUrl))
      if (!selfListed && canonicalSelf) add('hreflangNoSelf', 'warning')
    }
  }
  if (input.expectLang && htmlLang && htmlLang.slice(0, 2).toLowerCase() !== input.expectLang) add('htmlLangMismatch', 'warning', { expected: input.expectLang, actual: htmlLang })
  if (!htmlLang) add('htmlLangMissing', 'warning')
  const ogMissing = ['og:title', 'og:description', 'og:image'].filter(k => !og[k])
  if (ogMissing.length) add('ogMissing', 'warning', { tags: ogMissing.join(', ') })
  if (!twitterCard) add('twitterMissing', 'notice')
  if (!jsonLdTypes.length && !jsonLdErrors) add('jsonLdMissing', 'notice')
  if (jsonLdErrors) add('jsonLdInvalid', 'error', { n: jsonLdErrors })
  if (imgWithoutAlt) add('imgNoAlt', 'warning', { n: imgWithoutAlt })
  if (!hasViewport) add('noViewport', 'error')
  if (ms > 2500) add('slow', 'warning', { ms })
  if (sizeKB > 500) add('heavy', 'notice', { kb: sizeKB })
  if (wordCount < 250) add('thinContent', 'notice', { n: wordCount })

  // ── Scores ──
  const titleScore = !title ? 0 : title.length < 25 ? 60 : title.length > 65 ? 75 : 100
  const metaScore = !description ? 0 : description.length < 70 ? 55 : description.length > 170 ? 80 : 100
  const h1Score = h1.length === 1 ? 100 : h1.length === 0 ? 0 : 70
  const speed = Math.max(0, Math.min(100, Math.round(100 - Math.max(0, ms - 600) / 40 - Math.max(0, sizeKB - 150) / 10)))
  const mobile = hasViewport ? 100 : 30
  const indexed = input.status >= 200 && input.status < 300 && !noindex && !blockedByRobots && (!canonical || canonicalSelf)
  const penalty = issues.reduce((s, i) => s + (i.severity === 'error' ? 12 : i.severity === 'warning' ? 5 : 1), 0)
  const base = Math.round((titleScore + metaScore + h1Score + speed + mobile) / 5)
  const score = Math.max(0, Math.min(100, Math.round(base * 0.5 + (100 - penalty) * 0.5)))

  return {
    url, finalUrl, status: input.status, redirects, ms, sizeKB,
    title, titleLen: title.length, description, metaLen: description.length,
    h1, h1Count: h1.length, h2Count, canonical: canonicalAbs, canonicalSelf,
    robotsMeta, xRobotsTag, noindex, blockedByRobots, htmlLang, hreflang, og, twitterCard,
    jsonLdTypes: Array.from(new Set(jsonLdTypes)), jsonLdErrors,
    images: imgs.length, imgWithoutAlt, wordCount, internalLinks, externalLinks,
    hasViewport, hasCanonical: !!canonical, hasOgImage: !!og['og:image'], hasStructuredData: jsonLdTypes.length > 0,
    indexed, score, meta: metaScore, h1Score, titleScore, speed, mobile, issues,
  }
}

/** Result for a URL that could not be fetched. */
export function failedResult(url: string, status = 0): AuditResult {
  return {
    ...analyzeHtml({ url, status: status || 0, html: '' }),
    indexed: false, score: 0, meta: 0, h1Score: 0, titleScore: 0, speed: 0, mobile: 0,
    issues: [status ? { code: 'httpStatus', severity: 'error', params: { status } } : { code: 'fetchFailed', severity: 'error' }],
  }
}

const EN: Record<string, string> = {
  httpStatus: 'Page returned HTTP {status}',
  redirected: 'URL redirects ({n} hop(s)) before the final page',
  titleMissing: 'Missing <title>',
  titleShort: 'Title too short ({n} chars, aim for 30–60)',
  titleLong: 'Title too long ({n} chars, keep under 60)',
  descMissing: 'Missing meta description',
  descShort: 'Meta description too short ({n} chars, aim for 120–160)',
  descLong: 'Meta description long ({n} chars, may be cut)',
  h1Missing: 'Missing H1',
  h1Multiple: '{n} H1 tags (use one)',
  noH2: 'No H2 subheadings',
  canonicalMissing: 'Missing canonical link',
  canonicalOther: 'Canonical points to another URL ({url})',
  noindex: 'Page has a noindex robots meta tag',
  xRobotsNoindex: 'X-Robots-Tag header says noindex',
  blockedRobots: 'Blocked by robots.txt',
  hreflangMissing: 'No hreflang alternates',
  xDefaultMissing: 'No x-default hreflang',
  hreflangNoSelf: 'hreflang alternates do not include the page itself',
  htmlLangMismatch: '<html lang> is "{actual}", expected "{expected}"',
  htmlLangMissing: 'Missing <html lang>',
  ogMissing: 'Missing Open Graph tags: {tags}',
  twitterMissing: 'Missing Twitter card',
  jsonLdMissing: 'No structured data (JSON-LD)',
  jsonLdInvalid: '{n} invalid JSON-LD block(s)',
  imgNoAlt: '{n} image(s) without alt text',
  noViewport: 'Missing viewport meta tag',
  slow: 'Slow response ({ms} ms)',
  heavy: 'Large HTML ({kb} KB)',
  thinContent: 'Thin content ({n} words)',
  fetchFailed: 'Page could not be fetched',
}

/** English sentence for an issue (AI prompts, logs). */
export function issueText(i: AuditIssue): string {
  const tpl = EN[i.code] || i.code
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (i.params && i.params[k] !== undefined ? String(i.params[k]) : m))
}
