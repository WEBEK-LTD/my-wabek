/**
 * Contacts export file building (CSV / XLSX), server-side only.
 *
 * Columns: phone,name,email,tags,status,created_at,var_<key>…
 *   - phone, name, email, tags (joined with ";") are what the CSV importer
 *     (ImportWizard → PUT /api/contacts) reads, and var_<key> columns are
 *     imported back as custom fields, so an export can be re-imported as is.
 *   - phone is written as +E.164 text (+966501234567).
 *   - status is active | blocked | opted_out; created_at is ISO 8601 UTC.
 * Text cells that a spreadsheet would run as a formula (= + - @ tab CR) are
 * prefixed with an apostrophe in CSV; in XLSX every value is a typed cell
 * (strings are never formulas) and the phone column is formatted as text.
 */
import Papa from 'papaparse'

export interface ExportContact {
  id: string
  phone: string
  name: string | null
  email: string | null
  tags: string[] | null
  variables: Record<string, unknown> | null
  is_blocked: boolean | null
  opted_out: boolean | null
  created_at: string
}

export const EXPORT_SELECT = 'id, phone, name, email, tags, variables, is_blocked, opted_out, created_at'
export const CORE_COLUMNS = ['phone', 'name', 'email', 'tags', 'status', 'created_at'] as const
export const VAR_PREFIX = 'var_'

/**
 * Neutralise spreadsheet formula injection (OWASP "CSV injection"): text that
 * starts with = + - @ tab or CR gets a leading apostrophe. Plain numbers and
 * phone-like text ("+90 555 123", "-12.5") cannot carry a payload and are
 * left as is (same rule as csvSafe in components/analytics/format.ts).
 */
export function escapeFormula(v: string): string {
  return /^[=+\-@\t\r]/.test(v) && !/^[+-]?[\d\s().-]+$/.test(v) ? `'${v}` : v
}

/** Undo escapeFormula on import: "'=x" → "=x" (only when the ' guards a formula char). */
export function unescapeFormula(v: string): string {
  const rest = v.slice(1)
  return v.startsWith("'") && escapeFormula(rest) !== rest ? rest : v
}

/** "+<digits>" for international numbers; a local number saved with a leading 0 stays as is. */
export const e164 = (phone: string) => {
  const d = String(phone || '').replace(/\D/g, '')
  return !d ? '' : d.startsWith('0') ? d : `+${d}`
}

export const contactStatus = (c: Pick<ExportContact, 'is_blocked' | 'opted_out'>) =>
  c.is_blocked ? 'blocked' : c.opted_out ? 'opted_out' : 'active'

const isoSeconds = (v: string) => {
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

const varText = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)

/** Accumulates rows and the union of custom-field keys. */
export class ExportSheet {
  rows: ExportContact[] = []
  private keys = new Set<string>()

  add(rows: ExportContact[]) {
    for (const r of rows) {
      this.rows.push(r)
      const vars = r.variables && typeof r.variables === 'object' && !Array.isArray(r.variables) ? r.variables : null
      if (vars) for (const k of Object.keys(vars)) if (this.keys.size < 200 || this.keys.has(k)) this.keys.add(k)
    }
  }

  varKeys(): string[] {
    return Array.from(this.keys).sort((a, b) => a.localeCompare(b))
  }

  header(): string[] {
    return [...CORE_COLUMNS, ...this.varKeys().map(k => VAR_PREFIX + k)]
  }

  /** CSV text (no BOM). */
  toCSV(): string {
    const keys = this.varKeys()
    const data = this.rows.map(c => [
      e164(c.phone), // digits only from the DB, so never a formula
      escapeFormula(c.name || ''),
      escapeFormula(c.email || ''),
      escapeFormula((c.tags || []).join(';')),
      contactStatus(c),
      isoSeconds(c.created_at),
      ...keys.map(k => escapeFormula(varText(c.variables?.[k]))),
    ])
    return Papa.unparse({ fields: this.header(), data }, { newline: '\r\n' })
  }

  /** XLSX workbook as a Buffer (exceljs is loaded lazily: it is large). */
  async toXLSX(): Promise<Buffer> {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    wb.creator = 'WABEK'
    wb.created = new Date()
    const ws = wb.addWorksheet('Contacts', { views: [{ state: 'frozen', ySplit: 1 }] })
    const keys = this.varKeys()
    ws.columns = [
      { header: 'phone', key: 'phone', width: 18, style: { numFmt: '@' } },
      { header: 'name', key: 'name', width: 24 },
      { header: 'email', key: 'email', width: 28 },
      { header: 'tags', key: 'tags', width: 24 },
      { header: 'status', key: 'status', width: 12 },
      { header: 'created_at', key: 'created_at', width: 20, style: { numFmt: 'yyyy-mm-dd hh:mm' } },
      ...keys.map(k => ({ header: VAR_PREFIX + k, key: VAR_PREFIX + k, width: 16 })),
    ]
    ws.getRow(1).font = { bold: true }
    for (const c of this.rows) {
      const created = new Date(c.created_at)
      const row: Record<string, string | Date> = {
        phone: e164(c.phone),
        name: c.name || '',
        email: c.email || '',
        tags: (c.tags || []).join(';'),
        status: contactStatus(c),
        created_at: Number.isNaN(created.getTime()) ? '' : created,
      }
      for (const k of keys) row[VAR_PREFIX + k] = varText(c.variables?.[k])
      const added = ws.addRow(row)
      // Explicit string cell + text format: Excel keeps the + and every digit.
      added.getCell('phone').value = e164(c.phone)
      added.getCell('phone').numFmt = '@'
    }
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } }
    const out = await wb.xlsx.writeBuffer()
    return Buffer.from(out as ArrayBuffer)
  }
}

export const exportFilename = (ext: 'csv' | 'xlsx', d = new Date()) =>
  `wabek-contacts-${d.toISOString().slice(0, 10)}.${ext}`
