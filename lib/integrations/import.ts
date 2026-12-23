// Contact import (#48): column mapping, validation and dedupe preview for rows
// coming from a CSV / Excel file, HubSpot or Zoho CRM. Pure — shared by the
// API (preview / commit) and the dashboard wizard; tested by
// scripts/integrations-check-import.mjs.
import { cleanEmail } from '../contact-input'
import { type PhoneProblem, normalizePhone, phoneProblem, plainPhone } from './util'

export type ImportTarget = 'phone' | 'name' | 'first_name' | 'last_name' | 'email' | 'tags' | 'company' | 'ignore' | `var:${string}`

export const CORE_TARGETS: ImportTarget[] = ['phone', 'name', 'first_name', 'last_name', 'email', 'tags', 'company']

export type Strategy = 'skip' | 'update' | 'merge'

export const MAX_IMPORT_ROWS = 10000

// Header names recognised whatever the file's language (Arabic as \u escapes).
const GUESS: Array<[ImportTarget, RegExp]> = [
  ['phone', /^(phone|mobile|mobile ?phone|phone ?number|whatsapp|tel|telephone|téléphone|portable|msisdn|cell|gsm|telefon|cep|numara|رقم|الهاتف|هاتف|جوال|الجوال|موبايل|واتساب)/i],
  ['first_name', /^(first ?name|firstname|given ?name|prénom|prenom|ad$|isim$|الاسم الأول)/i],
  ['last_name', /^(last ?name|lastname|surname|family ?name|nom de famille|soyad|soyadı|اسم العائلة|العائلة)/i],
  ['name', /^(name|full ?name|contact ?name|display ?name|nom|ad soyad|isim soyisim|الاسم|اسم)/i],
  ['email', /^(e-?mail|email ?address|courriel|e-?posta|البريد|بريد)/i],
  ['tags', /^(tags?|labels?|étiquettes?|etiketler?|الوسوم|وسوم)/i],
  ['company', /^(company|company ?name|organization|organisation|account ?name|société|societe|şirket|firma|الشركة|شركة)/i],
]

/** Best-guess target for each column (each core target used once; the rest ignored). */
// Other CRMs' export headers (#130): "Person - Phone" (Pipedrive), "Phone 1 - Value" /
// "Phone 1 - Label" (Google Contacts), "Work phone" (Kommo / Bitrix24), "Account Name" (Salesforce).
const EXPORT_PREFIX = /^(person|contact|lead|organization|organisation|deal)\s*-\s*/i
const SKIP = /-\s*(label|type)$|^(phone|e-?mail)\s*\d*\s*-\s*(label|type)/i
const EXTRA: Array<[ImportTarget, RegExp]> = [
  ['phone', /^((work|home|other|private|business|mobile|direct)\s*(phone|tel)|cell ?phone)/i],
  ['email', /^((work|home|other|private|business)\s*e-?mail)/i],
  ['company', /^(account ?name|organization ?\d* ?- ?name|org(anization)? name)/i],
]

export function guessMapping(headers: string[]): Record<string, ImportTarget> {
  const used = new Set<ImportTarget>()
  const out: Record<string, ImportTarget> = {}
  for (const h of headers) {
    const clean = String(h || '').trim().replace(EXPORT_PREFIX, '')
    if (SKIP.test(clean)) { out[h] = 'ignore'; continue }
    const hit = GUESS.find(([t, re]) => !used.has(t) && re.test(clean)) || EXTRA.find(([t, re]) => !used.has(t) && re.test(clean))
    if (hit) { out[h] = hit[0]; used.add(hit[0]) } else out[h] = 'ignore'
  }
  // A "Mobile" column next to a "Phone" one: keep the first, but prefer one whose header mentions WhatsApp.
  const wa = headers.find(h => /whatsapp|واتساب/i.test(h))
  if (wa && out[wa] !== 'phone') {
    for (const h of headers) if (out[h] === 'phone') out[h] = 'ignore'
    out[wa] = 'phone'
  }
  return out
}

export function customKey(header: string): string {
  const raw = header.toLowerCase().startsWith('var_') ? header.slice(4) : header
  const key = raw.trim().replace(/\s+/g, '_').replace(/[^\w.-]/g, '').slice(0, 64)
  return ['__proto__', 'constructor', 'prototype'].includes(key) ? '' : key
}

export interface Candidate {
  row: number // 1-based data row
  phone: string
  name: string
  email: string
  tags: string[]
  vars: Record<string, string>
  error?: PhoneProblem | 'invalid_email'
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function toCandidates(rows: Record<string, unknown>[], mapping: Record<string, ImportTarget>, opts: { defaultCc?: string; extraTags?: string[] } = {}): Candidate[] {
  const cols = Object.entries(mapping).filter(([, t]) => t && t !== 'ignore')
  return rows.slice(0, MAX_IMPORT_ROWS).map((r, i) => {
    let phoneRaw = '', name = '', first = '', last = '', email = '', company = ''
    const tags: string[] = [...(opts.extraTags || [])]
    const vars: Record<string, string> = {}
    for (const [col, t] of cols) {
      const v = String(r[col] ?? '').trim()
      if (!v) continue
      if (t === 'phone') phoneRaw = phoneRaw || v
      else if (t === 'name') name = v
      else if (t === 'first_name') first = v
      else if (t === 'last_name') last = v
      else if (t === 'email') email = cleanEmail(v).toLowerCase()
      else if (t === 'company') company = v
      else if (t === 'tags') tags.push(...v.split(/[;,|]/).map(s => s.trim()).filter(Boolean))
      else if (t.startsWith('var:')) { const k = customKey(t.slice(4)); if (k) vars[k] = v.slice(0, 500) }
    }
    if (company) vars.company = company.slice(0, 200)
    const fullName = (name || [first, last].filter(Boolean).join(' ')).slice(0, 200)
    const problem = phoneProblem(phoneRaw, opts.defaultCc)
    const phone = problem ? '' : normalizePhone(phoneRaw, opts.defaultCc)
    const c: Candidate = { row: i + 1, phone, name: fullName, email: email.slice(0, 200), tags: Array.from(new Set(tags.map(t => t.slice(0, 50)))).slice(0, 20), vars }
    if (problem) c.error = problem
    else if (email && !EMAIL.test(email)) c.error = 'invalid_email'
    return c
  })
}

/** hidden: the person who imports may not see this customer. */
export interface ImportPlan {
  /** Rows of the file. */
  total: number
  invalid: Candidate[]
  /** Rows whose number came before; the first one is imported. */
  repeated: Candidate[]
  /** The rows to send, with the mapped columns only; `row` is the place in the file. */
  ready: Array<{ row: number; data: Record<string, unknown> }>
  mapping: Record<string, ImportTarget>
}

/** What the browser works out before it sends a file in parts (each part is checked again on the server). */
export function planImport(rows: Record<string, unknown>[], mapping: Record<string, ImportTarget>, defaultCc?: string): ImportPlan {
  const columns = Object.keys(mapping).filter(h => mapping[h] && mapping[h] !== 'ignore')
  const plan: ImportPlan = { total: 0, invalid: [], repeated: [], ready: [], mapping: Object.fromEntries(columns.map(h => [h, mapping[h]])) }
  const seen = new Set<string>()
  for (const c of toCandidates(rows, mapping, { defaultCc })) {
    plan.total++
    if (c.error) plan.invalid.push(c)
    else if (seen.has(c.phone)) plan.repeated.push(c)
    else {
      seen.add(c.phone)
      plan.ready.push({ row: c.row, data: Object.fromEntries(columns.map(h => [h, rows[c.row - 1][h]])) })
    }
  }
  return plan
}

export interface ExistingContact { id: string; phone: string; name: string | null; email: string | null; tags: string[] | null; variables: Record<string, unknown> | null; hidden?: boolean }

export type Verdict = 'new' | 'update' | 'email_match' | 'duplicate_in_file' | 'invalid' | 'hidden'

export interface Classified extends Candidate { verdict: Verdict; existingId?: string; existingName?: string | null }

/**
 * Dedupe: phone is the contact key. A row whose phone already exists is an
 * update; a new phone whose email belongs to another contact is flagged
 * (email_match — not imported, shown in the preview); repeated phones in the
 * file keep the first row. Customers the person may not see are left alone
 * (hidden), without telling their names.
 */
export function classify(cands: Candidate[], existing: ExistingContact[]): Classified[] {
  const byPhone = new Map<string, ExistingContact>()
  for (const e of existing) { const p = plainPhone(e.phone); if (e.phone === p || !byPhone.has(p)) byPhone.set(p, e) }
  const byEmail = new Map(existing.filter(e => e.email).map(e => [String(e.email).toLowerCase(), e]))
  const seen = new Set<string>()
  return cands.map(c => {
    if (c.error) return { ...c, verdict: 'invalid' as Verdict }
    if (seen.has(c.phone)) return { ...c, verdict: 'duplicate_in_file' as Verdict }
    seen.add(c.phone)
    const hit = byPhone.get(c.phone)
    const mail = c.email ? byEmail.get(c.email) : undefined
    if ((hit || mail)?.hidden) return { ...c, verdict: 'hidden' as Verdict }
    if (hit) return { ...c, verdict: 'update' as Verdict, existingId: hit.id, existingName: hit.name }
    if (mail) return { ...c, verdict: 'email_match' as Verdict, existingId: mail.id, existingName: mail.name }
    return { ...c, verdict: 'new' as Verdict }
  })
}

export function summarize(list: Classified[]) {
  const counts: Record<Verdict, number> = { new: 0, update: 0, email_match: 0, duplicate_in_file: 0, invalid: 0, hidden: 0 }
  for (const c of list) counts[c.verdict]++
  return counts
}

/** The patch for an existing contact under `strategy` (null = nothing to change). */
export function mergePatch(e: ExistingContact, c: Candidate, strategy: Strategy): Record<string, unknown> | null {
  if (strategy === 'skip') return null
  const patch: Record<string, unknown> = {}
  const tags = Array.from(new Set([...(e.tags || []), ...c.tags])).slice(0, 50)
  const vars = { ...(e.variables || {}) } as Record<string, unknown>
  if (strategy === 'update') {
    if (c.name && c.name !== e.name) patch.name = c.name
    if (c.email && c.email !== e.email) patch.email = c.email
    for (const [k, v] of Object.entries(c.vars)) vars[k] = v
  } else {
    if (c.name && !e.name) patch.name = c.name
    if (c.email && !e.email) patch.email = c.email
    for (const [k, v] of Object.entries(c.vars)) if (vars[k] === undefined || vars[k] === '') vars[k] = v
  }
  if (tags.length !== (e.tags || []).length) patch.tags = tags
  if (JSON.stringify(vars) !== JSON.stringify(e.variables || {})) patch.variables = vars
  return Object.keys(patch).length ? patch : null
}
