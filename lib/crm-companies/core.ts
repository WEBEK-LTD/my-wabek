// Companies / B2B (#96) — pure validation and helpers (no server imports).

export const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'] as const
export type CompanySize = (typeof COMPANY_SIZES)[number]

export interface CompanyAddress { line?: string; city?: string; region?: string; postal_code?: string; country?: string }

export interface CompanyInput {
  name: string
  domain: string | null
  industry: string | null
  size: CompanySize | null
  phone: string | null
  website: string | null
  address: CompanyAddress
  owner_id: string | null
  tags: string[]
  notes: string | null
}

/** Free e-mail providers: their domain never identifies a company. */
export const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.fr', 'hotmail.com', 'hotmail.fr', 'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com',
  'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.de', 'yandex.com', 'yandex.ru', 'mail.ru', 'zoho.com', 'orange.fr', 'free.fr', 'laposte.net',
  'wanadoo.fr', 'sfr.fr', 'hotmail.co.uk', 'yahoo.co.uk', 'mail.com',
])

/**
 * "https://www.Acme.com/about" / "acme.com" / "info@acme.com" → "acme.com".
 * Null when it is not a plausible domain.
 */
export function normalizeDomain(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let s = raw.trim().toLowerCase()
  if (!s) return null
  if (s.includes('@')) s = s.slice(s.lastIndexOf('@') + 1)
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\/\//, '')
  s = s.split(/[/?#]/)[0].split(':')[0].replace(/\.$/, '')
  s = s.replace(/^www\d?\./, '')
  if (!/^[a-z0-9.-]{3,253}$/.test(s) || !s.includes('.') || s.startsWith('.') || s.startsWith('-') || s.includes('..')) return null
  const tld = s.slice(s.lastIndexOf('.') + 1)
  if (!/^[a-z]{2,24}$|^xn--[a-z0-9-]{2,59}$/.test(tld)) return null
  return s
}

/** Company domain of an e-mail address (null for free mail providers). */
export function domainFromEmail(email: string | null | undefined): string | null {
  if (!email || !email.includes('@')) return null
  const d = normalizeDomain(email)
  return d && !FREE_MAIL_DOMAINS.has(d) ? d : null
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type CompanyError = 'invalid_name' | 'invalid_domain' | 'invalid_size' | 'invalid_website'

/**
 * Validate a posted company. `partial` = PATCH (only keys present are
 * returned). The domain may be given as a website or e-mail; a website
 * without a domain fills the domain.
 */
export function sanitizeCompany(raw: unknown, partial = false): { ok: true; values: Partial<CompanyInput> } | { ok: false; error: CompanyError } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: Partial<CompanyInput> = {}
  const has = (k: string) => Object.prototype.hasOwnProperty.call(r, k)
  if (!partial || has('name')) {
    const name = str(r.name, 200)
    if (!name) return { ok: false, error: 'invalid_name' }
    out.name = name
  }
  if (has('website')) {
    const w = str(r.website, 500)
    if (w && !normalizeDomain(w)) return { ok: false, error: 'invalid_website' }
    out.website = w ? (/^https?:\/\//i.test(w) ? w : `https://${w}`) : null
  }
  if (has('domain')) {
    const d = str(r.domain, 260)
    if (d) {
      const n = normalizeDomain(d)
      if (!n) return { ok: false, error: 'invalid_domain' }
      out.domain = n
    } else out.domain = null
  } else if (!partial && out.website) {
    out.domain = normalizeDomain(out.website)
  }
  if (out.domain && FREE_MAIL_DOMAINS.has(out.domain)) return { ok: false, error: 'invalid_domain' }
  if (has('industry')) out.industry = str(r.industry, 80) || null
  if (has('size')) {
    const s = str(r.size, 20)
    if (s && !(COMPANY_SIZES as readonly string[]).includes(s)) return { ok: false, error: 'invalid_size' }
    out.size = (s || null) as CompanySize | null
  }
  if (has('phone')) out.phone = str(r.phone, 40) || null
  if (has('notes')) out.notes = str(r.notes, 10000) || null
  if (has('owner_id')) out.owner_id = typeof r.owner_id === 'string' && UUID_RE.test(r.owner_id) ? r.owner_id : null
  if (has('tags')) {
    const list = Array.isArray(r.tags) ? r.tags : typeof r.tags === 'string' ? r.tags.split(',') : []
    out.tags = Array.from(new Set(list.filter((x): x is string => typeof x === 'string').map(x => x.trim().slice(0, 60)).filter(Boolean))).slice(0, 30)
  }
  if (has('address')) {
    const a = (r.address && typeof r.address === 'object' ? r.address : {}) as Record<string, unknown>
    const addr: CompanyAddress = {}
    for (const k of ['line', 'city', 'region', 'postal_code', 'country'] as const) { const v = str(a[k], k === 'line' ? 300 : 100); if (v) addr[k] = v }
    out.address = addr
  }
  return { ok: true, values: out }
}

/** CSV / import row → company input (header names in en / ar / fr / tr are accepted). */
export const IMPORT_HEADERS: Record<string, keyof CompanyInput | 'city' | 'country'> = {
  name: 'name', company: 'name', 'company name': 'name', 'الشركة': 'name', 'اسم الشركة': 'name', entreprise: 'name', société: 'name', societe: 'name', şirket: 'name', sirket: 'name', firma: 'name',
  domain: 'domain', 'النطاق': 'domain', domaine: 'domain', alan: 'domain',
  website: 'website', site: 'website', url: 'website', 'الموقع': 'website', 'site web': 'website', 'web sitesi': 'website',
  industry: 'industry', 'القطاع': 'industry', secteur: 'industry', sektör: 'industry', sektor: 'industry',
  size: 'size', employees: 'size', 'الحجم': 'size', taille: 'size', büyüklük: 'size',
  phone: 'phone', 'الهاتف': 'phone', téléphone: 'phone', telephone: 'phone', telefon: 'phone',
  city: 'city', 'المدينة': 'city', ville: 'city', şehir: 'city', sehir: 'city',
  country: 'country', 'الدولة': 'country', pays: 'country', ülke: 'country', ulke: 'country',
  notes: 'notes', 'ملاحظات': 'notes', notlar: 'notes',
}

export function importRowToCompany(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const address: Record<string, string> = {}
  for (const [k, v] of Object.entries(row || {})) {
    const key = IMPORT_HEADERS[k.trim().toLowerCase()]
    if (!key || v === null || v === undefined || v === '') continue
    if (key === 'city' || key === 'country') address[key] = String(v)
    else out[key] = String(v)
  }
  if (Object.keys(address).length) out.address = address
  return out
}

/**
 * Minimal CSV parser (quotes, escaped quotes, commas / semicolons, CRLF). First row = headers.
 * Empty rows are left out; `rowNumbers` gets the number a spreadsheet shows for each row returned.
 */
export function parseCsv(text: string, maxRows = 5000, rowNumbers: number[] = []): Array<Record<string, string>> {
  const src = String(text || '').replace(/^﻿/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] || ''
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let line = 0
  const endRow = () => {
    row.push(cell); cell = ''
    line++
    if (row.some(c => c.trim())) { if (rows.push(row) > 1) rowNumbers.push(line) }
    row = []
  }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
      continue
    }
    if (ch === '"') quoted = true
    else if (ch === sep) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      endRow()
      if (rows.length > maxRows) break
    } else cell += ch
  }
  if (cell || row.length) endRow()
  if (!rows.length) return []
  const headers = rows[0].map(h => h.trim())
  return rows.slice(1, maxRows + 1).map(r => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? '').trim()])))
}
