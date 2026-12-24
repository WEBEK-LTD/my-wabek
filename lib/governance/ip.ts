// IP allow-list matching (IPv4 / IPv6, single addresses and CIDR ranges).
// Pure — no server imports — so it is unit-tested and shared with the UI.
import { isIP } from 'net'

export const MAX_ALLOWLIST_ENTRIES = 100

/** Bytes of an IPv4 / IPv6 address (IPv4-mapped IPv6 → IPv4). null when invalid. */
export function ipBytes(raw: string): number[] | null {
  let ip = String(raw || '').trim().replace(/^\[|\]$/g, '')
  const zone = ip.indexOf('%')
  if (zone >= 0) ip = ip.slice(0, zone)
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)
  if (mapped) ip = mapped[1]
  const kind = isIP(ip)
  if (kind === 4) return ip.split('.').map(Number)
  if (kind !== 6) return null
  let [head, tail] = ip.includes('::') ? ip.split('::') : [ip, null as string | null]
  const toGroups = (s: string) => (s ? s.split(':') : [])
  let headG = toGroups(head)
  let tailG = tail === null ? [] : toGroups(tail)
  // An embedded IPv4 tail (::ffff:1.2.3.4 handled above; e.g. 64:ff9b::1.2.3.4).
  const fixV4 = (g: string[]) => {
    const last = g[g.length - 1]
    if (last && last.includes('.')) {
      const b = last.split('.').map(Number)
      g.splice(g.length - 1, 1, ((b[0] << 8) | b[1]).toString(16), ((b[2] << 8) | b[3]).toString(16))
    }
  }
  if (tail === null) fixV4(headG); else fixV4(tailG)
  const missing = 8 - headG.length - tailG.length
  if (missing < 0 || (tail === null && missing !== 0)) return null
  const groups = [...headG, ...Array(tail === null ? 0 : missing).fill('0'), ...tailG]
  const out: number[] = []
  for (const g of groups) {
    const n = parseInt(g || '0', 16)
    if (!Number.isFinite(n) || n < 0 || n > 0xffff) return null
    out.push(n >> 8, n & 0xff)
  }
  return out.length === 16 ? out : null
}

export interface IpRule { bytes: number[]; prefix: number; text: string }

/** Parses "1.2.3.4", "10.0.0.0/8", "2001:db8::/32". null when invalid. */
export function parseIpRule(raw: string): IpRule | null {
  const text = String(raw || '').trim()
  if (!text || text.length > 64) return null
  const [addr, bits, extra] = text.split('/')
  if (extra !== undefined) return null
  const bytes = ipBytes(addr)
  if (!bytes) return null
  const max = bytes.length * 8
  let prefix = max
  if (bits !== undefined) {
    if (!/^\d{1,3}$/.test(bits)) return null
    prefix = Number(bits)
    if (prefix > max) return null
    // Very wide ranges would make the allow-list meaningless.
    if (prefix < (bytes.length === 4 ? 8 : 16)) return null
  }
  return { bytes, prefix, text }
}

export function ruleMatches(rule: IpRule, ip: string): boolean {
  const b = ipBytes(ip)
  if (!b || b.length !== rule.bytes.length) return false
  let bits = rule.prefix
  for (let i = 0; i < b.length && bits > 0; i++) {
    const take = Math.min(8, bits)
    const mask = (0xff << (8 - take)) & 0xff
    if ((b[i] & mask) !== (rule.bytes[i] & mask)) return false
    bits -= take
  }
  return true
}

/** Whether `ip` is inside any entry of the list (invalid entries are ignored). */
export function ipInList(ip: string, list: readonly string[]): boolean {
  for (const raw of list) {
    const r = parseIpRule(raw)
    if (r && ruleMatches(r, ip)) return true
  }
  return false
}

/**
 * Cleans a posted allow-list: trims, drops duplicates, rejects invalid
 * entries. Returns the entries or the first invalid one.
 */
export function normalizeAllowlist(input: unknown): { ok: true; list: string[] } | { ok: false; invalid: string; tooMany?: true } {
  const arr = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[\s,;]+/) : []
  const seen = new Set<string>()
  const list: string[] = []
  for (const v of arr) {
    const s = String(v ?? '').trim()
    if (!s) continue
    if (!parseIpRule(s)) return { ok: false, invalid: s.slice(0, 64) }
    if (seen.has(s)) continue
    seen.add(s)
    list.push(s)
  }
  if (list.length > MAX_ALLOWLIST_ENTRIES) return { ok: false, invalid: '', tooMany: true }
  return { ok: true, list }
}

export interface IpPolicy {
  ip_allowlist_enabled: boolean
  ip_allowlist: readonly string[]
  ip_owner_exempt: boolean
  ip_allowlist_api?: boolean
}

/**
 * Whether a caller coming from `ip` may use the account. Off / empty list →
 * always allowed (an enabled but empty list never locks anyone out). The
 * owner passes when `ip_owner_exempt`. Unknown client IP → allowed only when
 * the list is off.
 */
export function ipAllowed(policy: IpPolicy | null | undefined, ip: string, opts: { isOwner: boolean; api?: boolean }): boolean {
  if (!policy || !policy.ip_allowlist_enabled) return true
  if (opts.api && !policy.ip_allowlist_api) return true
  if (!policy.ip_allowlist?.length) return true
  if (opts.isOwner && policy.ip_owner_exempt && !opts.api) return true
  return ipInList(ip, policy.ip_allowlist)
}
