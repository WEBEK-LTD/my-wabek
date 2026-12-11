// Lead form submissions → CSV (crm/gaps #6). PURE: used by the dashboard
// export (/api/lead-capture/export) and the public API
// (/api/v1/lead-forms/export), and by unit tests.
//
// Columns: submitted_at, form, contact name / phone, consent, welcome status,
// page / referrer, UTM keys, then one column per form field (the union of the
// selected forms' fields, by key, labelled with the first label seen).
// Cells are guarded against spreadsheet formula injection.
import { UTM_KEYS, isUuid } from './core'

export const EXPORT_MAX_ROWS = 20_000
export const EXPORT_MAX_FORMS = 50
export const EXPORT_MAX_DAYS = 366

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export interface ExportFilter {
  /** Form ids (empty = every form of the account). */
  formIds: string[]
  /** Inclusive UTC day bounds as ISO timestamps (null = open). */
  fromIso: string | null
  toIso: string | null
}

export type FilterResult = { ok: true; filter: ExportFilter } | { ok: false; code: 'invalid_form' | 'invalid_date' | 'range_too_long' | 'too_many_forms'; error: string }

const asList = (v: unknown): string[] => (Array.isArray(v) ? v : String(v ?? '').split(',')).map(x => String(x).trim()).filter(Boolean)

/** Validates ?forms=<id,id>&from=YYYY-MM-DD&to=YYYY-MM-DD (also form_id / form_ids). */
export function parseExportFilter(q: Record<string, unknown>, now = Date.now()): FilterResult {
  const ids = Array.from(new Set([...asList(q.forms), ...asList(q.form_ids), ...asList(q.form_id)]))
  if (ids.some(id => !isUuid(id))) return { ok: false, code: 'invalid_form', error: 'forms must be form ids separated by commas' }
  if (ids.length > EXPORT_MAX_FORMS) return { ok: false, code: 'too_many_forms', error: `At most ${EXPORT_MAX_FORMS} forms per export` }
  const from = String(q.from ?? '').trim()
  const to = String(q.to ?? '').trim()
  for (const d of [from, to]) {
    if (d && (!DATE_RE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`)))) return { ok: false, code: 'invalid_date', error: 'Dates must be YYYY-MM-DD' }
  }
  const fromMs = from ? Date.parse(`${from}T00:00:00.000Z`) : null
  const toMs = to ? Date.parse(`${to}T23:59:59.999Z`) : null
  if (fromMs !== null && toMs !== null && fromMs > toMs) return { ok: false, code: 'invalid_date', error: '"from" is after "to"' }
  const span = ((toMs ?? now) - (fromMs ?? (toMs ?? now) - EXPORT_MAX_DAYS * 86_400_000)) / 86_400_000
  if (fromMs !== null && span > EXPORT_MAX_DAYS + 1) return { ok: false, code: 'range_too_long', error: `At most ${EXPORT_MAX_DAYS} days per export` }
  return { ok: true, filter: { formIds: ids, fromIso: fromMs === null ? null : new Date(fromMs).toISOString(), toIso: toMs === null ? null : new Date(toMs).toISOString() } }
}

/** OWASP "CSV injection": text starting with = + - @ tab / CR gets a leading apostrophe (numbers / phones are left alone). */
export function safeCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  const s = typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return /^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d\s().-]+$/.test(s) ? `'${s}` : s
}

export function csvLine(cells: unknown[]): string {
  return cells.map(c => {
    const s = safeCell(c)
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(',')
}

export interface ExportForm { id: string; name: string; fields: unknown }
export interface ExportSubmission {
  form_id: string; created_at: string; data?: unknown; utm?: unknown; page_url?: string | null; referrer?: string | null
  consent?: boolean | null; welcome_status?: string | null; contact_id?: string | null; deal_id?: string | null
  contacts?: { name?: string | null; phone?: string | null; email?: string | null } | null
}

/** Field columns: union of the forms' field keys in form order (first label wins). */
export function fieldColumns(forms: ExportForm[]): Array<{ key: string; label: string }> {
  const out: Array<{ key: string; label: string }> = []
  const seen = new Set<string>()
  for (const f of forms) {
    for (const raw of Array.isArray(f.fields) ? f.fields : []) {
      const key = String((raw as { key?: unknown })?.key || '').trim()
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push({ key, label: String((raw as { label?: unknown })?.label || key).trim() || key })
    }
  }
  return out
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

/** The CSV text (UTF-8 BOM so Excel reads Arabic correctly; CRLF line ends). */
export function submissionsCsv(forms: ExportForm[], rows: ExportSubmission[], opts: { bom?: boolean } = {}): string {
  const names = new Map(forms.map(f => [f.id, f.name]))
  const fields = fieldColumns(forms)
  const header = ['submitted_at', 'form', 'contact_name', 'contact_phone', 'contact_email', 'consent', 'welcome_status', 'page_url', 'referrer', ...UTM_KEYS, ...fields.map(f => f.label), 'contact_id', 'deal_id', 'form_id']
  const lines = [csvLine(header)]
  for (const r of rows) {
    const data = obj(r.data)
    const utm = obj(r.utm)
    const c = r.contacts || {}
    lines.push(csvLine([
      r.created_at, names.get(r.form_id) || '', c.name || '', c.phone || '', c.email || '', r.consent ? 'yes' : 'no', r.welcome_status || '',
      r.page_url || '', r.referrer || '', ...UTM_KEYS.map(k => utm[k] ?? ''),
      ...fields.map(f => { const v = data[f.key]; return typeof v === 'boolean' ? (v ? 'yes' : 'no') : v ?? '' }),
      r.contact_id || '', r.deal_id || '', r.form_id,
    ]))
  }
  return (opts.bom === false ? '' : '﻿') + lines.join('\r\n') + '\r\n'
}

export function exportFileName(filter: ExportFilter, today = new Date().toISOString().slice(0, 10)): string {
  const a = filter.fromIso ? filter.fromIso.slice(0, 10) : ''
  const b = filter.toIso ? filter.toIso.slice(0, 10) : today
  return `lead-submissions_${a ? `${a}_to_` : ''}${b}.csv`
}
