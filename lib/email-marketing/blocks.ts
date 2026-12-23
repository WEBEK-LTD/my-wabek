// Email marketing block editor model + renderer. PURE (no server imports):
// used by the dashboard preview and by the sender, so what the editor shows is
// exactly what goes out.
//
// Output is table-based, inline-styled HTML (works in Outlook / Gmail / Apple
// Mail) with a light palette by default and a prefers-color-scheme: dark
// variant; plus a plain-text alternative.

import { hexColor } from '../hex-color'
import { fillGaps, GAP } from '../growth/core/text'

export const BLOCK_TYPES = ['heading', 'text', 'image', 'button', 'divider', 'spacer'] as const
export type BlockType = (typeof BLOCK_TYPES)[number]
export type Align = 'start' | 'center' | 'end'

export type Block =
  | { id: string; type: 'heading'; text: string; level: 1 | 2; align: Align }
  | { id: string; type: 'text'; text: string; align: Align; autolink?: boolean }
  | { id: string; type: 'image'; url: string; alt: string; link: string; width: 'full' | 'half' }
  | { id: string; type: 'button'; label: string; url: string; align: Align; color: string }
  | { id: string; type: 'divider' }
  | { id: string; type: 'spacer'; height: number }

export const MAX_BLOCKS = 60
const HEX = /^#[0-9a-f]{6}$/i
const ALIGNS: Align[] = ['start', 'center', 'end']

const str = (v: unknown, max: number) => (typeof v === 'string' ? v : '').slice(0, max)
const align = (v: unknown): Align => (ALIGNS.includes(v as Align) ? v as Align : 'start')

/** http(s) URL (https only when `httpsOnly`), or '' when unusable. "shop.com/sale" gets its https://. */
export function cleanUrl(v: unknown, httpsOnly = false): string {
  let s = str(v, 2000).trim()
  if (!s) return ''
  if (/^[^\s<>"'/:?#@]+\.[^\s<>"'/:?#@.]{2,}(?::\d{2,5})?(?:[/?#][^\s<>"']*)?$/.test(s)) s = `https://${s}`
  try {
    const u = new URL(s)
    if (u.username || u.password) return ''
    if (httpsOnly ? u.protocol !== 'https:' : !['http:', 'https:'].includes(u.protocol)) return ''
    if (!u.hostname.includes('.')) return ''
    return u.toString()
  } catch { return '' }
}

let seq = 0
export const newBlockId = () => `b${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

export function defaultBlock(type: BlockType, brandColor = '#0B8A92'): Block {
  const id = newBlockId()
  switch (type) {
    case 'heading': return { id, type, text: '', level: 1, align: 'start' }
    case 'text': return { id, type, text: '', align: 'start' }
    case 'image': return { id, type, url: '', alt: '', link: '', width: 'full' }
    case 'button': return { id, type, label: '', url: '', align: 'start', color: HEX.test(brandColor) ? brandColor : '#0B8A92' }
    case 'divider': return { id, type }
    case 'spacer': return { id, type, height: 24 }
  }
}

export interface BlockProblem { id: string; field: 'url' | 'link' | 'label' | 'color'; code: 'url_invalid' | 'image_url_invalid' | 'url_missing' | 'label_missing' | 'color_invalid' }

/** What has to be put right before the email can go out (links that would be dropped, a button without a link …). */
export function blockProblems(blocks: Block[]): BlockProblem[] {
  const out: BlockProblem[] = []
  for (const b of blocks) {
    if (b.type === 'image') {
      if (b.url.trim() && !cleanUrl(b.url, true)) out.push({ id: b.id, field: 'url', code: 'image_url_invalid' })
      if (b.link.trim() && !cleanUrl(b.link)) out.push({ id: b.id, field: 'link', code: 'url_invalid' })
    }
    if (b.type === 'button') {
      const label = !!b.label.trim(), url = !!b.url.trim()
      if (url && !cleanUrl(b.url)) out.push({ id: b.id, field: 'url', code: 'url_invalid' })
      if (label && !url) out.push({ id: b.id, field: 'url', code: 'url_missing' })
      if (url && !label) out.push({ id: b.id, field: 'label', code: 'label_missing' })
      if (!hexColor(b.color)) out.push({ id: b.id, field: 'color', code: 'color_invalid' })
    }
  }
  return out
}

/** Blocks as the editor stores them: complete links in their final form, unfinished ones as typed. */
export const draftBlocks = (raw: unknown): Block[] => cleanBlocks(raw, true)

/**
 * Sanitize blocks from a request / storage. Unknown blocks are dropped, and so
 * are links and colours that cannot be used, except in a draft: only what
 * cleanBlocks(…) without `draft` returns may be rendered or sent.
 */
export function cleanBlocks(raw: unknown, draft = false): Block[] {
  const link = (v: unknown, httpsOnly?: boolean) => cleanUrl(v, httpsOnly) || (draft ? str(v, 2000).trim() : '')
  if (!Array.isArray(raw)) return []
  const out: Block[] = []
  const ids = new Set<string>()
  for (const r of raw.slice(0, MAX_BLOCKS)) {
    if (!r || typeof r !== 'object') continue
    const b = r as Record<string, unknown>
    let id = str(b.id, 40).replace(/[^\w-]/g, '') || newBlockId()
    if (ids.has(id)) id = newBlockId()
    ids.add(id)
    switch (b.type) {
      case 'heading': out.push({ id, type: 'heading', text: str(b.text, 300), level: b.level === 2 ? 2 : 1, align: align(b.align) }); break
      case 'text': out.push({ id, type: 'text', text: str(b.text, 5000), align: align(b.align) }); break
      case 'image': out.push({ id, type: 'image', url: link(b.url, true), alt: str(b.alt, 200), link: link(b.link), width: b.width === 'half' ? 'half' : 'full' }); break
      case 'button': out.push({ id, type: 'button', label: str(b.label, 80), url: link(b.url), align: align(b.align), color: hexColor(b.color) || (draft && b.color ? str(b.color, 20) : '#0b8a92') }); break
      case 'divider': out.push({ id, type: 'divider' }); break
      case 'spacer': out.push({ id, type: 'spacer', height: Math.max(8, Math.min(96, Math.round(Number(b.height) || 24))) }); break
    }
  }
  return out
}

/** A plain-text message (CRM journey email step) as one text block: blank line = paragraph. */
export function textEmailBlocks(body: string, opts: { autolink?: boolean } = {}): Block[] {
  const text = str(body, 5000).trim()
  return text ? [{ id: 'body', type: 'text', text, align: 'start', ...(opts.autolink ? { autolink: true } : {}) }] : []
}

/** Bare http(s) URLs in plain text (trailing punctuation left out), in order of appearance. */
export function textUrls(text: string): string[] {
  const out: string[] = []
  for (const m of String(text || '').matchAll(URL_IN_TEXT)) {
    const u = cleanUrl(trimUrl(m[0]))
    if (u && !out.includes(u)) out.push(u)
  }
  return out
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/gi
const trimUrl = (u: string) => u.replace(/[.,;:!?)\]}]+$/, '')

/**
 * Escaped HTML of plain text with its bare URLs turned into links (`href`
 * maps a URL to the tracked href). Used by text blocks marked autolink
 * (journey emails), so click tracking also covers links typed in the body.
 */
export function linkifyText(text: string, href: (url: string) => string): string {
  let out = ''
  let last = 0
  for (const m of String(text || '').matchAll(URL_IN_TEXT)) {
    const raw = trimUrl(m[0])
    const at = m.index ?? 0
    const url = cleanUrl(raw)
    out += escapeHtml(text.slice(last, at))
    out += url ? `<a href="${escapeHtml(href(url))}" target="_blank">${escapeHtml(raw)}</a>` : escapeHtml(raw)
    last = at + raw.length
  }
  return out + escapeHtml(text.slice(last))
}

/** Blocks with something to send (empty text / buttons without a URL are not "content"). */
export function hasContent(blocks: Block[]): boolean {
  return blocks.some(b => (b.type === 'heading' || b.type === 'text') ? !!b.text.trim()
    : b.type === 'image' ? !!b.url : b.type === 'button' ? !!(b.label.trim() && b.url) : false)
}

/** Distinct link targets in block order — the only URLs click tracking will ever redirect to. */
export function extractLinks(blocks: Block[]): string[] {
  const out: string[] = []
  for (const b of blocks) {
    if (b.type === 'text' && b.autolink) {
      for (const u of textUrls(b.text)) if (!out.includes(u)) out.push(u)
      continue
    }
    const u = b.type === 'button' ? b.url : b.type === 'image' ? b.link : ''
    if (u && !out.includes(u)) out.push(u)
  }
  return out
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
}

export interface MergeData { name?: string | null; email?: string | null }

/**
 * {{name}} / {{first_name}} / {{email}} with fallbacks: {{first_name|there}}. Escaped by the caller when needed.
 * Without a value and a fallback the text closes up: "Hi {{first_name}}, …" → "Hi, …". Used by the subject, the
 * preview text, the body and the editor's preview alike.
 */
export function applyMerge(s: string, d: MergeData): string {
  const name = String(d.name || '').trim()
  const vals: Record<string, string> = { name, first_name: name.split(/\s+/)[0] || '', email: String(d.email || '') }
  return s.split('\n').map(line => {
    const filled = line.replace(/\{\{\s*(name|first_name|email)\s*(?:\|\s*([^}]{0,80}))?\}\}/gi, (_m, k: string, fb?: string) => vals[k.toLowerCase()] || (fb || '').trim() || GAP)
    return filled.includes(GAP) ? fillGaps(filled) : filled
  }).join('\n')
}

export interface FooterText {
  /** "You receive this email because you are a customer of {company}." */
  reason: string
  unsubscribe: string
}

export interface RenderOptions {
  subject: string
  preheader?: string | null
  lang: 'en' | 'ar' | 'fr' | 'tr'
  brandColor?: string
  company?: string | null
  address?: string | null
  footer: FooterText
  /** Unsubscribe link ('#' in previews). */
  unsubscribeUrl: string
  /** Tracked href for a link (index into extractLinks). Default: the URL itself. */
  linkHref?: (url: string, index: number) => string
  openPixelUrl?: string | null
  merge?: MergeData
  /** Preview only: render the dark palette regardless of the client setting. */
  forceDark?: boolean
}

const PALETTE = {
  light: { canvas: '#F3F5F7', card: '#FFFFFF', ink: '#14202B', body: '#3B4752', muted: '#6B7680', line: '#E3E7EB' },
  dark: { canvas: '#0E1419', card: '#18212A', ink: '#F2F5F7', body: '#C9D1D8', muted: '#8C98A3', line: '#2A3540' },
}

/** Paragraphs from plain text: blank line = new paragraph, single newline = <br>. */
function paragraphs(text: string): string[] {
  return text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
}

export function renderEmail(blocks: Block[], o: RenderOptions): { html: string; text: string } {
  const rtl = o.lang === 'ar'
  const dir = rtl ? 'rtl' : 'ltr'
  const start = rtl ? 'right' : 'left'
  const end = rtl ? 'left' : 'right'
  const al = (a: Align) => (a === 'center' ? 'center' : a === 'end' ? end : start)
  const brand = HEX.test(o.brandColor || '') ? o.brandColor! : '#0B8A92'
  const p = o.forceDark ? PALETTE.dark : PALETTE.light
  const links = extractLinks(blocks)
  const rawHref = (u: string) => (o.linkHref ? o.linkHref(u, links.indexOf(u)) : u)
  const href = (u: string) => escapeHtml(rawHref(u))
  const merge = (s: string) => applyMerge(s, o.merge || {})
  const font = rtl ? "Tahoma,'Segoe UI',Arial,sans-serif" : "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

  const rows: string[] = []
  const textParts: string[] = []
  for (const b of blocks) {
    switch (b.type) {
      case 'heading': {
        const t = merge(b.text).trim()
        if (!t) break
        const size = b.level === 1 ? 26 : 20
        rows.push(`<tr><td class="em-ink" style="padding:8px 32px;font-family:${font};font-size:${size}px;line-height:1.3;font-weight:700;color:${p.ink};text-align:${al(b.align)}">${escapeHtml(t)}</td></tr>`)
        textParts.push(t.toUpperCase() === t ? t : t, '')
        break
      }
      case 'text': {
        const ps = paragraphs(merge(b.text))
        if (!ps.length) break
        rows.push(`<tr><td class="em-body" style="padding:8px 32px;font-family:${font};font-size:16px;line-height:1.6;color:${p.body};text-align:${al(b.align)}">${ps.map(x => `<p style="margin:0 0 12px">${(b.autolink ? linkifyText(x, rawHref) : escapeHtml(x)).replace(/\n/g, '<br>')}</p>`).join('')}</td></tr>`)
        textParts.push(ps.join('\n\n'), '')
        break
      }
      case 'image': {
        if (!b.url) break
        const w = b.width === 'half' ? 268 : 536
        const img = `<img src="${escapeHtml(b.url)}" alt="${escapeHtml(b.alt)}" width="${w}" style="display:block;width:100%;max-width:${w}px;height:auto;border:0;border-radius:10px;margin:0 auto">`
        rows.push(`<tr><td style="padding:8px 32px" align="center">${b.link ? `<a href="${href(b.link)}" target="_blank">${img}</a>` : img}</td></tr>`)
        if (b.alt) textParts.push(`[${b.alt}]${b.link ? ` ${b.link}` : ''}`, '')
        break
      }
      case 'button': {
        if (!b.label.trim() || !b.url) break
        const label = escapeHtml(merge(b.label).trim())
        rows.push(`<tr><td style="padding:12px 32px" align="${al(b.align)}"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-radius:10px;background:${b.color}"><a href="${href(b.url)}" target="_blank" style="display:inline-block;padding:13px 26px;font-family:${font};font-size:16px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:10px">${label}</a></td></tr></table></td></tr>`)
        textParts.push(`${merge(b.label).trim()}: ${b.url}`, '')
        break
      }
      case 'divider':
        rows.push(`<tr><td style="padding:12px 32px"><div class="em-line" style="height:1px;line-height:1px;font-size:0;background:${p.line}">&nbsp;</div></td></tr>`)
        textParts.push('———', '')
        break
      case 'spacer':
        rows.push(`<tr><td style="height:${b.height}px;line-height:${b.height}px;font-size:0">&nbsp;</td></tr>`)
        break
    }
  }

  const company = String(o.company || '').trim()
  const address = String(o.address || '').trim()
  const unsub = escapeHtml(o.unsubscribeUrl)
  const footer = `<tr><td class="em-muted" style="padding:20px 32px 28px;font-family:${font};font-size:12px;line-height:1.6;color:${p.muted};text-align:center">`
    + `${escapeHtml(o.footer.reason)}<br>`
    + (company ? `<strong>${escapeHtml(company)}</strong>${address ? ' · ' : ''}` : '')
    + (address ? escapeHtml(address).replace(/\n/g, ', ') : '')
    + `<br><a href="${unsub}" target="_blank" style="color:${p.muted};text-decoration:underline">${escapeHtml(o.footer.unsubscribe)}</a></td></tr>`

  const preheader = String(o.preheader || '').trim()
  const darkCss = `.em-canvas{background:${PALETTE.dark.canvas}!important}.em-card{background:${PALETTE.dark.card}!important}.em-ink{color:${PALETTE.dark.ink}!important}.em-body{color:${PALETTE.dark.body}!important}.em-muted,.em-muted a{color:${PALETTE.dark.muted}!important}.em-line{background:${PALETTE.dark.line}!important}`
  const html = `<!DOCTYPE html><html lang="${o.lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(o.subject)}</title>`
    + `<style>body{margin:0;padding:0}a{color:${brand}}@media (max-width:620px){.em-card{width:100%!important;border-radius:0!important}}@media (prefers-color-scheme:dark){${darkCss}}</style></head>`
    + `<body class="em-canvas" style="margin:0;padding:0;background:${p.canvas}">`
    + (preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(merge(preheader))}${'&#8199;&#65279;&#847; '.repeat(20)}</div>` : '')
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-canvas" style="background:${p.canvas}" dir="${dir}"><tr><td align="center" style="padding:24px 12px">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="em-card" style="width:100%;max-width:600px;background:${p.card};border-radius:16px;overflow:hidden">`
    + `<tr><td style="height:6px;line-height:6px;font-size:0;background:${brand}">&nbsp;</td></tr><tr><td style="height:20px;line-height:20px;font-size:0">&nbsp;</td></tr>`
    + rows.join('')
    + `<tr><td style="height:12px;line-height:12px;font-size:0">&nbsp;</td></tr></table>`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">${footer}</table>`
    + `</td></tr></table>`
    + (o.openPixelUrl ? `<img src="${escapeHtml(o.openPixelUrl)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">` : '')
    + `</body></html>`

  const text = [...textParts, '—', o.footer.reason, [company, address.replace(/\n/g, ', ')].filter(Boolean).join(' · '), `${o.footer.unsubscribe}: ${o.unsubscribeUrl}`]
    .filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n').trim()
  return { html, text }
}
