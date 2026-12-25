// The message a short link hands to WhatsApp: /l/<code>?text=… opens the link's
// WhatsApp chat with that text typed, so a shop can put the order in it.

/** WhatsApp's own limit for a text message. */
export const LINK_TEXT_MAX = 4096

/** A WhatsApp address that opens a chat and accepts a `text` (not a group invite, channel or catalogue). */
export function takesWhatsAppText(url: string): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (u.port || u.username) return false
  const host = u.hostname.replace(/^www\./, ''), path = u.pathname.replace(/\/+$/, '')
  if (host === 'wa.me') return /^(\/\+?\d+)?$/.test(path)
  return ['api.whatsapp.com', 'web.whatsapp.com', 'whatsapp.com'].includes(host) && path === '/send'
}

/** The visitor's text as WhatsApp should show it, or null when there is none. */
export function visitorText(raw: unknown): string | null {
  const first = Array.isArray(raw) ? raw[0] : raw
  if (typeof first !== 'string') return null
  const text = first.replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    // Half a surrogate pair cannot be put in a URL
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')
  if (!text.trim()) return null
  return text.length <= LINK_TEXT_MAX ? text : text.slice(0, LINK_TEXT_MAX).replace(/[\uD800-\uDBFF]$/, '')
}

/**
 * Where a short link leads: the stored address, with the visitor's text when it
 * opens a WhatsApp chat (in place of the text stored in the link; the other
 * parameters stay as they are). Any other site never gets the text from us.
 *
 * Written into the address here, not left to the host: Netlify copies a request's
 * query to a redirect that has none, but with "+" for spaces, which WhatsApp may
 * show as plus signs, and not at all when the address already has a query.
 */
export function withVisitorText(destination: string, raw: unknown): string {
  const text = visitorText(raw)
  if (!text || !takesWhatsAppText(destination)) return destination
  const u = new URL(destination)
  const kept = u.search.slice(1).split('&').filter(p => p && !/^text(=|$)/i.test(p))
  return `${u.origin}${u.pathname}?${[...kept, `text=${encodeURIComponent(text)}`].join('&')}`
}
