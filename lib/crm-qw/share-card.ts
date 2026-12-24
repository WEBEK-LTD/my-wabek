// Share card of a tracked WhatsApp link (/w/<code>) — PURE, no I/O.
//
// When the short link is pasted in WhatsApp, Facebook, Telegram, Slack…,
// the app's link-preview crawler fetches it. Crawlers get a small 200 HTML
// page with Open Graph tags (the card); people keep the wa.me redirect.
// Also: which instances can back a link, and phone normalisation for wa.me.

export const SHARE_TITLE_MAX = 100
export const SHARE_DESC_MAX = 200
export const SHARE_IMAGE_URL_MAX = 1000
/** WhatsApp skips og:image files much above ~600 KB, so uploads are kept under this. */
export const SHARE_IMAGE_MAX_BYTES = 600 * 1024
export const SHARE_IMAGE_W = 1200
export const SHARE_IMAGE_H = 630
export const SHARE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const DEFAULT_SHARE_DESCRIPTION = 'Chat with us on WhatsApp'
export const DEFAULT_SHARE_DESCRIPTION_AR = 'تواصل معنا على واتساب'

/** The default description, in Arabic when the link's own texts are Arabic. */
export function defaultShareDescription(...samples: (string | null | undefined)[]): string {
  return samples.some(s => typeof s === 'string' && /[\u0600-\u06FF]/.test(s)) ? DEFAULT_SHARE_DESCRIPTION_AR : DEFAULT_SHARE_DESCRIPTION
}
/** The WABEK mark in public/, used when the account has no logo. */
export const DEFAULT_SHARE_IMAGE = { path: '/brand/logo-mark-512.png', width: 512, height: 512, type: 'image/png' }

// Link-preview fetchers (not search/SEO bots in general: those keep the redirect).
const PREVIEW_UA = /whatsapp|facebookexternalhit|facebot|facebookcatalog|meta-externalagent|twitterbot|telegrambot|slackbot|slack-imgproxy|linkedinbot|discordbot|skypeuripreview|googlebot|google-inspectiontool|applebot|pinterestbot|pinterest\/0\.|vkshare|redditbot|iframely|embedly/i

/** True for the user agents of link-preview crawlers (WhatsApp, Facebook, X, Telegram…). */
export function isPreviewCrawler(userAgent: unknown): boolean {
  return typeof userAgent === 'string' && PREVIEW_UA.test(userAgent)
}

/* ── Field validation (create / update) ─────────────────────────────────── */

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  // Control characters and line breaks never belong in a card title.
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}

/** An absolute https URL (no credentials), or null. */
export function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim() || v.length > SHARE_IMAGE_URL_MAX) return null
  try {
    const u = new URL(v.trim())
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return null
    return u.toString()
  } catch { return null }
}

/**
 * share_title / share_description / share_image_url (+ width/height) from a
 * request body; only the keys present are returned. '' or null clears a field.
 */
export function shareFields(b: Record<string, unknown>): { error: string } | Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (b.share_title !== undefined) {
    if (typeof b.share_title === 'string' && b.share_title.trim().length > SHARE_TITLE_MAX) return { error: `share_title is limited to ${SHARE_TITLE_MAX} characters` }
    out.share_title = clean(b.share_title, SHARE_TITLE_MAX)
  }
  if (b.share_description !== undefined) {
    if (typeof b.share_description === 'string' && b.share_description.trim().length > SHARE_DESC_MAX) return { error: `share_description is limited to ${SHARE_DESC_MAX} characters` }
    out.share_description = clean(b.share_description, SHARE_DESC_MAX)
  }
  if (b.share_image_url !== undefined) {
    if (b.share_image_url === null || b.share_image_url === '') {
      out.share_image_url = null; out.share_image_width = null; out.share_image_height = null
    } else {
      const url = httpsUrl(b.share_image_url)
      if (!url) return { error: 'share_image_url must be an https URL (max 1000 characters)' }
      out.share_image_url = url
      const dim = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 10000 ? v : null)
      out.share_image_width = dim(b.share_image_width)
      out.share_image_height = out.share_image_width ? dim(b.share_image_height) : null
      if (!out.share_image_height) out.share_image_width = null
    }
  }
  return out
}

/* ── Numbers a link can open ────────────────────────────────────────────── */

/**
 * Digits of a WhatsApp number with its country code, for wa.me, or null.
 * "+966 50 123 4567" → "966501234567"; "00966…" → "966…". A local number
 * ("050…") has no country code and cannot be used.
 */
export function waPhoneDigits(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  let d = String(raw).split('@')[0].split(':')[0].replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith('0') || d.length < 8 || d.length > 15) return null
  return d
}

export interface InstanceRow {
  id: string; display_name?: string | null; name?: string | null; phone_number?: string | null
  status?: string | null; is_default?: boolean | null; instance_type?: string | null; type?: string | null
}
export interface LinkNumber { id: string; display_name: string | null; name: string | null; phone_number: string; status: string; is_default: boolean; channel: string }

/**
 * Instances that can back a link: any channel (WhatsApp Web, Cloud API…)
 * with a usable phone. Placeholders ('pending', 'unknown') are left out.
 * Connected first, then the default one, then the order given.
 */
export function linkableNumbers(rows: InstanceRow[] | null | undefined): LinkNumber[] {
  const out: (LinkNumber & { i: number })[] = []
  ;(rows || []).forEach((r, i) => {
    const phone = waPhoneDigits(r.phone_number)
    if (!r?.id || !phone) return
    out.push({
      id: r.id, display_name: r.display_name || null, name: r.name || null, phone_number: phone,
      status: r.status || 'disconnected', is_default: !!r.is_default, channel: r.instance_type || r.type || 'wa_web', i,
    })
  })
  const rank = (n: LinkNumber) => (n.status === 'connected' ? 0 : 2) + (n.is_default ? 0 : 1)
  return out.sort((a, b) => rank(a) - rank(b) || a.i - b.i).map(({ i: _i, ...n }) => n)
}

/* ── Card values + crawler HTML ─────────────────────────────────────────── */

export interface ShareCardInput {
  code: string
  origin: string // https://host of the short link
  link: { name: string; prefilled_text?: string | null; share_title?: string | null; share_description?: string | null; share_image_url?: string | null; share_image_width?: number | null; share_image_height?: number | null }
  businessName?: string | null
  logoUrl?: string | null
}
export interface ShareCard {
  title: string; description: string; url: string; siteName: string | null
  image: { url: string; width: number | null; height: number | null; type: string | null }
  large: boolean
}

export function imageTypeOf(url: string): string | null {
  const ext = (url.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase()
  return ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : null
}

/** Card values with defaults: business / link name, "Chat with us on WhatsApp" (Arabic for Arabic links), logo or WABEK mark. */
export function shareCard(i: ShareCardInput): ShareCard {
  const origin = i.origin.replace(/\/+$/, '')
  const business = clean(i.businessName, SHARE_TITLE_MAX)
  const title = clean(i.link.share_title, SHARE_TITLE_MAX) || business || clean(i.link.name, SHARE_TITLE_MAX) || 'WhatsApp'
  const description = clean(i.link.share_description, SHARE_DESC_MAX) || defaultShareDescription(title, i.link.name, i.link.prefilled_text)
  const own = httpsUrl(i.link.share_image_url)
  const logo = httpsUrl(i.logoUrl)
  const image = own
    ? { url: own, width: i.link.share_image_width || null, height: i.link.share_image_height || null, type: imageTypeOf(own) }
    : logo
      ? { url: logo, width: null, height: null, type: imageTypeOf(logo) }
      : { url: origin + DEFAULT_SHARE_IMAGE.path, width: DEFAULT_SHARE_IMAGE.width, height: DEFAULT_SHARE_IMAGE.height, type: DEFAULT_SHARE_IMAGE.type }
  return { title, description, url: `${origin}/w/${i.code}`, siteName: business, image, large: !!own }
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const escapeHtml = (s: string) => String(s).replace(/[&<>"']/g, c => ESC[c])

/** The 200 page served to link-preview crawlers. Every value is HTML-escaped. */
export function shareCardHtml(c: ShareCard, waUrl: string): string {
  const m = (attr: 'property' | 'name', key: string, value: string | number | null | undefined) =>
    value === null || value === undefined || value === '' ? '' : `<meta ${attr}="${key}" content="${escapeHtml(String(value))}">\n`
  return '<!doctype html>\n<html><head>\n<meta charset="utf-8">\n'
    + `<title>${escapeHtml(c.title)}</title>\n`
    + m('name', 'description', c.description)
    + `<link rel="canonical" href="${escapeHtml(c.url)}">\n`
    + m('name', 'robots', 'noindex')
    + m('property', 'og:type', 'website')
    + m('property', 'og:site_name', c.siteName)
    + m('property', 'og:title', c.title)
    + m('property', 'og:description', c.description)
    + m('property', 'og:url', c.url)
    + m('property', 'og:image', c.image.url)
    + m('property', 'og:image:secure_url', c.image.url)
    + m('property', 'og:image:type', c.image.type)
    + m('property', 'og:image:width', c.image.width)
    + m('property', 'og:image:height', c.image.height)
    + m('property', 'og:image:alt', c.title)
    + m('name', 'twitter:card', c.large ? 'summary_large_image' : 'summary')
    + m('name', 'twitter:title', c.title)
    + m('name', 'twitter:description', c.description)
    + m('name', 'twitter:image', c.image.url)
    + '</head><body>\n'
    + `<h1>${escapeHtml(c.title)}</h1>\n<p>${escapeHtml(c.description)}</p>\n`
    + `<p><a href="${escapeHtml(waUrl)}">WhatsApp</a></p>\n`
    + '</body></html>\n'
}

/* ── Client-side resize (cover crop to 1200×630) ────────────────────────── */

/** Source rectangle that fills a w×h target without stretching (centre crop). */
export function coverCrop(srcW: number, srcH: number, w = SHARE_IMAGE_W, h = SHARE_IMAGE_H): { sx: number; sy: number; sw: number; sh: number } {
  const target = w / h
  if (srcW / srcH > target) { const sw = Math.round(srcH * target); return { sx: Math.round((srcW - sw) / 2), sy: 0, sw, sh: srcH } }
  const sh = Math.round(srcW / target)
  return { sx: 0, sy: Math.round((srcH - sh) / 2), sw: srcW, sh }
}

/** Output size: 1200×630, or the source's own size when it is smaller (same 1.91:1 crop). */
export function outputSize(srcW: number, srcH: number): { w: number; h: number } {
  const c = coverCrop(srcW, srcH)
  if (c.sw >= SHARE_IMAGE_W) return { w: SHARE_IMAGE_W, h: SHARE_IMAGE_H }
  return { w: Math.max(1, c.sw), h: Math.max(1, Math.round(c.sw * SHARE_IMAGE_H / SHARE_IMAGE_W)) }
}

/** JPEG qualities tried in turn until the file fits SHARE_IMAGE_MAX_BYTES. */
export const JPEG_QUALITIES = [0.86, 0.78, 0.7, 0.6, 0.5] as const

/* ── Image size from the bytes (PNG / JPEG / WebP) ──────────────────────── */

/** Pixel size read from the file header, or null when it cannot be read. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const u16be = (o: number) => (b[o] << 8) | b[o + 1]
  const u32be = (o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]
  const u16le = (o: number) => b[o] | (b[o + 1] << 8)
  const u24le = (o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)
  const ok = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null)
  const ascii = (from: number, to: number) => String.fromCharCode(...Array.from(b.subarray(from, to)))
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 4) === 'PNG' && ascii(12, 16) === 'IHDR') return ok(u32be(16), u32be(20))
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let o = 2
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) { o++; continue }
      const marker = b[o + 1]
      if (marker === 0xff) { o++; continue }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue }
      const len = u16be(o + 2)
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return ok(u16be(o + 7), u16be(o + 5))
      if (len < 2) return null
      o += 2 + len
    }
    return null
  }
  if (b.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    const chunk = ascii(12, 16)
    if (chunk === 'VP8X') return ok(u24le(24) + 1, u24le(27) + 1)
    if (chunk === 'VP8 ') return ok(u16le(26) & 0x3fff, u16le(28) & 0x3fff)
    if (chunk === 'VP8L') { const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return ok((v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1) }
  }
  return null
}
