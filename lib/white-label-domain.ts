// White-label custom domains: ownership proof + DNS instructions (server-side).
//
// A domain is only served with the account's branding and added to the
// hosting aliases after its owner proves control of it with a DNS TXT record:
//   _wabek-verify.<domain>  TXT  "wabek-verify=<token>"
// The token is an HMAC of (account, domain) — nothing to store, and it is
// different for every account, so nobody can reuse another account's record.
import crypto from 'crypto'
import dns from 'dns'
import { getJwtSecret, safeFetch } from './security'

export const VERIFY_LABEL = '_wabek-verify'

export function domainVerifyToken(userId: string, domain: string): string {
  const key = process.env.WHITE_LABEL_VERIFY_SECRET || getJwtSecret() || 'wabek-white-label'
  return crypto.createHmac('sha256', key).update(`wl-domain:${userId}:${domain.toLowerCase()}`).digest('hex').slice(0, 32)
}

export function domainVerification(userId: string, domain: string) {
  return {
    type: 'TXT' as const,
    name: `${VERIFY_LABEL}.${domain}`,
    host: hostLabel(domain) === '@' ? VERIFY_LABEL : `${VERIFY_LABEL}.${hostLabel(domain)}`,
    value: `wabek-verify=${domainVerifyToken(userId, domain)}`,
  }
}

/** Whether the TXT record proving ownership of `domain` for `userId` is published. */
export async function hasVerificationRecord(userId: string, domain: string): Promise<boolean> {
  const { name, value } = domainVerification(userId, domain)
  try {
    const records = await dns.promises.resolveTxt(name)
    return records.some(chunks => chunks.join('').trim() === value)
  } catch {
    return false // NXDOMAIN / no TXT / resolver error
  }
}

/** Host the customer's CNAME must point to (config, not hard-coded in the page). */
export function dnsTarget(): string {
  const raw = process.env.WHITE_LABEL_CNAME_TARGET || process.env.NEXT_PUBLIC_NETLIFY_URL || 'wabek.netlify.app'
  return raw.replace(/^https?:\/\//, '').split('/')[0].toLowerCase()
}

// Common multi-label public suffixes (co.uk, com.tr, …). Not the whole Public
// Suffix List, but it covers the registries our customers use; for anything
// else the DNS table also shows the full record name.
const MULTI_LABEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'org.nz', 'net.nz',
  'com.tr', 'net.tr', 'org.tr', 'biz.tr', 'gen.tr', 'web.tr', 'av.tr',
  'com.sa', 'net.sa', 'org.sa', 'com.eg', 'net.eg', 'org.eg', 'com.qa', 'com.kw', 'com.bh', 'com.om',
  'com.jo', 'com.lb', 'com.iq', 'com.ly', 'com.dz', 'co.ma', 'net.ma', 'com.tn', 'com.sy', 'com.ps', 'com.ye',
  'ae.org', 'co.ae', 'net.ae', 'org.ae',
  'co.za', 'com.ng', 'co.ke', 'com.gh', 'co.tz', 'co.ug',
  'com.br', 'com.mx', 'com.ar', 'com.co', 'com.pe', 'com.cl', 'com.ve', 'com.ec', 'com.uy',
  'co.in', 'net.in', 'org.in', 'co.id', 'com.my', 'com.sg', 'com.ph', 'com.pk', 'com.bd', 'com.vn', 'co.th',
  'co.jp', 'ne.jp', 'or.jp', 'co.kr', 'or.kr', 'com.cn', 'net.cn', 'org.cn', 'com.hk', 'com.tw', 'co.il', 'org.il',
  'com.ru', 'com.ua', 'com.pl', 'co.at', 'or.at', 'com.es', 'com.pt', 'com.gr', 'com.cy', 'com.mt',
])

/** The registrable domain ("example.co.uk" for "app.example.co.uk"). */
export function registrableDomain(domain: string): string {
  const parts = domain.toLowerCase().split('.').filter(Boolean)
  if (parts.length <= 2) return parts.join('.')
  const last2 = parts.slice(-2).join('.')
  return MULTI_LABEL_SUFFIXES.has(last2) ? parts.slice(-3).join('.') : last2
}

/** The "Name / Host" to type in the DNS panel: the subdomain part, or "@" for an apex domain. */
export function hostLabel(domain: string): string {
  const d = domain.toLowerCase()
  const reg = registrableDomain(d)
  return d === reg ? '@' : d.slice(0, d.length - reg.length - 1)
}

export function dnsInstructions(domain: string) {
  const host = hostLabel(domain)
  return {
    target: dnsTarget(),
    host,
    // An apex domain cannot have a CNAME at most DNS providers: they need an
    // ALIAS / ANAME / flattened CNAME record instead.
    apex: host === '@',
    zone: registrableDomain(domain),
  }
}

export type DnsStatus = 'ok' | 'pending' | 'error'

const addresses = async (host: string): Promise<string[]> => {
  const r = await Promise.allSettled([dns.promises.resolve4(host), dns.promises.resolve6(host)])
  return r.flatMap(x => (x.status === 'fulfilled' ? x.value : []))
}

/** Our server answers under this name (branding endpoint, a fixed shape). */
async function answersAsUs(domain: string): Promise<boolean> {
  try {
    const r = await safeFetch(`https://${domain}/api/white-label/public`, { timeoutMs: 6000, maxBytes: 200_000, maxRedirects: 0, httpsOnly: true })
    return r.status === 200 && 'settings' in (JSON.parse(r.body.toString('utf8')) as object)
  } catch { return false }
}

/**
 * Whether the customer's domain points to us. A CNAME is the clear case. A root
 * domain has none (its provider flattens it to addresses), so the addresses are
 * compared, and as a last word the domain itself is asked.
 */
export async function checkDomainDns(domain: string): Promise<{ status: DnsStatus; cname?: string }> {
  const target = dnsTarget()
  const appHost = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/^https?:\/\//, '').split('/')[0].toLowerCase()
  const cnames = (await dns.promises.resolveCname(domain).catch(() => [])).map(c => c.toLowerCase().replace(/\.$/, ''))
  if (cnames.some(c => c === target || (!!appHost && c === appHost))) return { status: 'ok', cname: cnames[0] }
  const [mine, ours] = await Promise.all([addresses(domain), addresses(target)])
  if (!mine.length && !cnames.length) return { status: 'error' }
  if (mine.some(a => ours.includes(a)) || (mine.length > 0 && await answersAsUs(domain))) return { status: 'ok', cname: cnames[0] }
  return { status: 'pending', cname: cnames[0] }
}
