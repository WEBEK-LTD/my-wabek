// Short links (Links page, /l/[code]): destination validation and click
// hygiene. Server-side only.
import { createHash } from 'crypto'
import { getJwtSecret } from './security'
import type { supabaseAdmin } from './supabase'

// Known URL shorteners: a short link to another short link hides the real
// destination (a classic phishing pattern) and can loop.
const SHORTENER_HOSTS = new Set([
  'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'v.gd', 'buff.ly', 'rebrand.ly',
  'cutt.ly', 'shorturl.at', 'rb.gy', 't.ly', 'tiny.cc', 'bl.ink', 's.id', 'lnkd.in', 'shorte.st', 'adf.ly',
  'bit.do', 'mcaf.ee', 'su.pr', 'x.co', 'tr.im', 'cli.gs', 'qr.ae', 'trib.al', 'soo.gd', 'clck.ru', 'u.to',
  'shorturl.com', 'short.io', 'short.link', 'tiny.one', 'urlz.fr', 'git.io', 'surl.li', 'ln.run', 'gg.gg',
  'cutt.us', 'kutt.it', 'yourls.org', 'po.st', 'db.tt', 'ift.tt', 'dlvr.it', 'wa.link',
])

function platformHosts(): string[] {
  const hosts = ['waabek.com', 'www.waabek.com']
  for (const v of [process.env.NEXT_PUBLIC_APP_URL, process.env.URL]) {
    try { if (v) hosts.push(new URL(v).hostname.toLowerCase()) } catch { /* ignore */ }
  }
  return hosts
}

function isPrivateHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true // raw IPv4: no legitimate campaign link needs one
  if (host.startsWith('[') || host.includes(':')) return true // raw IPv6
  return false
}

export type LinkRejection = 'invalid_url' | 'scheme' | 'credentials' | 'private_host' | 'shortener' | 'self_link'

/**
 * Validate a short-link destination. Only absolute http(s) URLs to a public
 * domain name; no embedded credentials, no other URL shortener, and no link
 * back into this platform's own short links (redirect loops).
 */
export function checkLinkDestination(raw: unknown): { url: string } | { reason: LinkRejection } {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return { reason: 'invalid_url' }
  let u: URL
  try { u = new URL(raw.trim()) } catch { return { reason: 'invalid_url' } }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { reason: 'scheme' }
  if (u.username || u.password) return { reason: 'credentials' }
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || (!host.includes('.') && host !== 'localhost')) return { reason: 'invalid_url' }
  if (isPrivateHost(host)) return { reason: 'private_host' }
  const bare = host.replace(/^www\./, '')
  if (SHORTENER_HOSTS.has(bare)) return { reason: 'shortener' }
  if (platformHosts().some(h => h === host || h.replace(/^www\./, '') === bare) && /^\/l\//.test(u.pathname)) {
    return { reason: 'self_link' }
  }
  return { url: u.toString() }
}

export const LINK_REJECTION_MESSAGES: Record<LinkRejection, string> = {
  invalid_url: 'A valid http(s) original_url is required',
  scheme: 'Only http:// and https:// links are allowed',
  credentials: 'Links with a user name or password in the address are not allowed',
  private_host: 'The link must point to a public website address',
  shortener: 'Links to other URL shorteners are not allowed — use the final destination address',
  self_link: 'A short link cannot point to another short link',
}

// Link-preview fetchers, crawlers and scripts: their "clicks" are not people.
const BOT_UA = /whatsapp|facebookexternalhit|facebookcatalog|facebot|meta-externalagent|twitterbot|slackbot|slack-imgproxy|telegrambot|discordbot|linkedinbot|skypeuripreview|googlebot|google-inspectiontool|adsbot|mediapartners-google|bingbot|bingpreview|yandex|baiduspider|duckduckbot|applebot|petalbot|ahrefsbot|semrushbot|mj12bot|dotbot|embedly|pinterestbot|redditbot|vkshare|line-poker|iframely|curl\/|wget\/|python-requests|python-urllib|aiohttp|httpx|go-http-client|okhttp|java\/|libwww|node-fetch|axios\/|headlesschrome|phantomjs|\bbot\b|crawler|spider|preview/i

export function isBotClick(method: string | undefined, userAgent: string | undefined): boolean {
  if (String(method || 'GET').toUpperCase() === 'HEAD') return true
  const ua = String(userAgent || '').trim()
  if (!ua) return true
  return BOT_UA.test(ua)
}

// ── Clicks per recipient ──────────────────────────────────────────────────────
// Every recipient of a campaign gets the account's short links in its text with
// the contact's id as the last part of the path: /l/<code>/<id>. The short-link
// page stores that contact's phone with the click. A link without it works as
// before. In the path and not in the query (`?r=`, still read), because Netlify
// copies a request's query to a redirect that has none: the site behind the link
// would get the id. The host does not matter: a white-label dashboard shows short
// links on its own domain.
const SHORT_LINK = /(?<![\w.-])((?:https?:\/\/)?(?:[\w-]+(?:\.[\w-]+)+|localhost)(?::\d+)?\/l\/([\w-]{1,64}))(?:\/[0-9a-f]{32}(?![\w-]))?/gi

/** The codes of the short links in a text that belong to the account. */
export async function ownLinkCodes(db: ReturnType<typeof supabaseAdmin>, userId: string, text: string): Promise<Set<string>> {
  const codes = Array.from(new Set(Array.from(text.matchAll(SHORT_LINK), m => m[2])))
  if (!codes.length) return new Set()
  const { data, error } = await db.from('tracked_links').select('short_code').eq('user_id', userId).in('short_code', codes)
  if (error) throw new Error(`short links not loaded: ${error.message}`)
  return new Set((data || []).map(l => l.short_code as string))
}

/** A campaign text for one recipient: the short links in `codes` name the contact. */
export function linksForContact(text: string, contactId: string, codes: ReadonlySet<string>): string {
  return text.replace(SHORT_LINK, (m, link, code) => (codes.has(code) ? `${link}/${contactId.replace(/-/g, '')}` : m))
}

/** The contact id in a recipient's short link, or null. */
export function linkContactId(r: unknown): string | null {
  const m = typeof r === 'string' ? r.match(/^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})/i) : null
  return m ? m.slice(1).join('-') : null
}

/**
 * Pseudonymous visitor id stored instead of the raw IP: a keyed hash, so
 * unique visitors can still be counted but the address cannot be read back.
 */
export function hashClickIp(ip: string): string {
  const salt = process.env.LINK_IP_SALT || getJwtSecret() || 'wabek-links'
  if (!ip) return ''
  return `h:${createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 24)}`
}
