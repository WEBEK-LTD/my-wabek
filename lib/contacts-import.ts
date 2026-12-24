// Checks a contacts file in the browser before it is sent (components/contacts/ImportWizard):
// which rows can be saved, and why the others cannot.
import { cellParts, cellTags } from './integrations/import'
import { type PhoneProblem, normalizePhone, phoneProblem } from './integrations/util'
import { cleanEmail, isEmail } from './contact-input'

export interface ImportColumns { phone: string; name: string; email: string; tags: string; vars: string[] }
export interface ImportRow { phone: string; name: string; email: string; tags: string; vars: string[] }

export interface CheckedRows {
  /** One row per number with its country code; the last row of a repeated number wins, as on the server. */
  ready: ImportRow[]
  /** The place of each ready row among the rows of the file, from 1. */
  places: number[]
  problems: Record<PhoneProblem, number>
  /** Rows whose number comes again later in the file. */
  repeated: number
  /** Rows saved without their e-mail address, which is not one. */
  badEmails: number
  /** The first rows of the file that are left out, by reason (`row`: place among the rows, from 1). */
  leftOut: Array<{ row: number; reason: PhoneProblem | 'repeated' | 'over' }>
  /** Numbers after the first `max`. */
  over: number
  /** The first rows of the file as they will be saved (`phone` as typed when there is a problem). */
  preview: Array<ImportRow & { problem: PhoneProblem | null }>
}

export function checkRows(rows: Array<Record<string, string>>, columns: ImportColumns, max: number, defaultCc?: string): CheckedRows {
  const problems: CheckedRows['problems'] = { missing_phone: 0, invalid_phone: 0, excel_phone: 0, local_phone: 0 }
  const byPhone = new Map<string, { row: ImportRow; at: number; badEmail: boolean }>()
  const leftOut: CheckedRows['leftOut'] = []
  const preview: CheckedRows['preview'] = []
  let repeated = 0
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const cell = (col: string) => (col ? String(r[col] ?? '').trim() : '')
    const typed = cellParts(cell(columns.phone))[0] || ''
    const problem = phoneProblem(typed, defaultCc)
    const mail = cleanEmail(cellParts(cell(columns.email))[0] || '')
    const badEmail = !!mail && !isEmail(mail)
    const row = {
      phone: problem ? typed : normalizePhone(typed, defaultCc),
      name: cell(columns.name), email: badEmail ? '' : mail, tags: cellTags(cell(columns.tags)).join(';'), vars: columns.vars.map(cell),
    }
    if (preview.length < 5) preview.push({ ...row, problem })
    if (problem) { problems[problem]++; leftOut.push({ row: i + 1, reason: problem }); continue }
    const before = byPhone.get(row.phone)
    if (before) { repeated++; leftOut.push({ row: before.at, reason: 'repeated' }); byPhone.delete(row.phone) }
    byPhone.set(row.phone, { row, at: i + 1, badEmail })
  }
  const ready = Array.from(byPhone.values())
  for (const x of ready.slice(max)) leftOut.push({ row: x.at, reason: 'over' })
  const kept = ready.slice(0, max)
  return { ready: kept.map(x => x.row), places: kept.map(x => x.at), problems, repeated, badEmails: kept.filter(x => x.badEmail).length, leftOut, over: Math.max(0, ready.length - max), preview }
}
