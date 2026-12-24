// vCard 3.0 for a rep's business card (roadmap #119) — pure.
// 3.0 is what iOS Contacts, Android and Outlook all import.

export interface VCardInput {
  fullName: string
  title?: string | null
  company?: string | null
  phone?: string | null      // digits (E.164 without +)
  whatsapp?: string | null   // digits
  email?: string | null
  website?: string | null
  address?: string | null
  note?: string | null
  url?: string | null        // the public card page
  photoUrl?: string | null
  socials?: Record<string, string | null | undefined>
}

/** RFC 6350 / 2426 text escaping. */
export const vEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '').replace(/,/g, '\\,').replace(/;/g, '\\;')

/** Fold lines longer than 75 octets (UTF-8), continuation lines start with a space. */
export function foldLine(line: string): string {
  const enc = new TextEncoder()
  if (enc.encode(line).length <= 75) return line
  const parts: string[] = []
  let cur = ''
  let curBytes = 0
  for (const ch of Array.from(line)) {
    const b = enc.encode(ch).length
    const limit = parts.length ? 74 : 75
    if (curBytes + b > limit) { parts.push(cur); cur = ''; curBytes = 0 }
    cur += ch
    curBytes += b
  }
  if (cur) parts.push(cur)
  return parts.join('\r\n ')
}

const plus = (d: string) => `+${d.replace(/\D/g, '')}`

/** Split a full name into vCard N parts (family;given). */
export function splitName(full: string): { given: string; family: string } {
  const p = full.trim().split(/\s+/)
  if (p.length < 2) return { given: p[0] || '', family: '' }
  return { given: p.slice(0, -1).join(' '), family: p[p.length - 1] }
}

export function buildVCard(c: VCardInput): string {
  const lines: string[] = ['BEGIN:VCARD', 'VERSION:3.0']
  const n = splitName(c.fullName)
  lines.push(`N:${vEscape(n.family)};${vEscape(n.given)};;;`)
  lines.push(`FN:${vEscape(c.fullName.trim())}`)
  if (c.company) lines.push(`ORG:${vEscape(c.company)}`)
  if (c.title) lines.push(`TITLE:${vEscape(c.title)}`)
  const phone = c.phone?.replace(/\D/g, '')
  const wa = c.whatsapp?.replace(/\D/g, '')
  if (phone) lines.push(`TEL;TYPE=WORK,VOICE:${plus(phone)}`)
  if (wa && wa !== phone) lines.push(`TEL;TYPE=CELL:${plus(wa)}`)
  if (c.email) lines.push(`EMAIL;TYPE=INTERNET,WORK:${vEscape(c.email)}`)
  if (c.website) lines.push(`URL;TYPE=WORK:${c.website}`)
  if (c.url) lines.push(`URL:${c.url}`)
  if (wa) lines.push(`X-SOCIALPROFILE;TYPE=whatsapp:https://wa.me/${wa}`)
  for (const [k, v] of Object.entries(c.socials || {})) if (v) lines.push(`X-SOCIALPROFILE;TYPE=${k.replace(/[^a-z]/gi, '').toLowerCase()}:${v}`)
  if (c.address) lines.push(`ADR;TYPE=WORK:;;${vEscape(c.address)};;;;`)
  if (c.photoUrl && /^https:\/\//.test(c.photoUrl)) lines.push(`PHOTO;VALUE=URI:${c.photoUrl}`)
  if (c.note) lines.push(`NOTE:${vEscape(c.note)}`)
  lines.push('END:VCARD')
  return lines.map(foldLine).join('\r\n') + '\r\n'
}

/** File name for the download: "<name>.vcf", safe on every OS. */
export function vcardFilename(fullName: string): string {
  const base = fullName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60)
  return `${base || 'contact'}.vcf`
}

// ── Social links ─────────────────────────────────────────────────────────────

export const SOCIALS = ['linkedin', 'instagram', 'facebook', 'x', 'tiktok', 'youtube'] as const
export type Social = (typeof SOCIALS)[number]
const SOCIAL_HOSTS: Record<Social, RegExp> = {
  linkedin: /(^|\.)linkedin\.com$/, instagram: /(^|\.)instagram\.com$/, facebook: /(^|\.)(facebook\.com|fb\.com)$/,
  x: /(^|\.)(x\.com|twitter\.com)$/, tiktok: /(^|\.)tiktok\.com$/, youtube: /(^|\.)(youtube\.com|youtu\.be)$/,
}
const SOCIAL_BASE: Record<Social, string> = {
  linkedin: 'https://www.linkedin.com/in/', instagram: 'https://www.instagram.com/', facebook: 'https://www.facebook.com/',
  x: 'https://x.com/', tiktok: 'https://www.tiktok.com/@', youtube: 'https://www.youtube.com/@',
}

/** A social profile from a URL or a handle; null when it is not that network. */
export function socialUrl(kind: Social, raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const v = raw.trim()
  if (!v) return null
  if (/^https?:\/\//i.test(v)) {
    try {
      const u = new URL(v)
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
      if (!SOCIAL_HOSTS[kind].test(u.hostname.toLowerCase())) return null
      u.protocol = 'https:'
      return u.toString().slice(0, 300)
    } catch { return null }
  }
  const handle = v.replace(/^@/, '')
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(handle)) return null
  return SOCIAL_BASE[kind] + handle
}

/** https URL or null. */
export function safeWebsite(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  let v = raw.trim()
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`
  try {
    const u = new URL(v)
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null
    return u.toString().slice(0, 300)
  } catch { return null }
}

/** URL-safe slug from a name (Latin letters kept, other scripts dropped). */
export function cardSlug(name: string, suffix?: string): string {
  const base = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  const s = [base, suffix].filter(Boolean).join('-').replace(/-+/g, '-').replace(/^-+|-+$/g, '')
  return s.length >= 3 ? s.slice(0, 60).replace(/-+$/, '') : `card-${suffix || Math.random().toString(36).slice(2, 8)}`
}

export const CARD_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/
