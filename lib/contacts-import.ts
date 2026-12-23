// Checks a contacts file in the browser before it is sent (components/contacts/ImportWizard):
// which rows can be saved, and why the others cannot.
import { type PhoneProblem, normalizePhone, phoneProblem } from './integrations/util'

export interface ImportColumns { phone: string; name: string; email: string; tags: string; vars: string[] }
export interface ImportRow { phone: string; name: string; email: string; tags: string; vars: string[] }

export interface CheckedRows {
  /** One row per number with its country code; the last row of a repeated number wins, as on the server. */
  ready: ImportRow[]
  problems: Record<PhoneProblem, number>
  /** Rows whose number comes again later in the file. */
  repeated: number
  /** Numbers after the first `max`. */
  over: number
  /** The first rows of the file as they will be saved (`phone` as typed when there is a problem). */
  preview: Array<ImportRow & { problem: PhoneProblem | null }>
}

export function checkRows(rows: Array<Record<string, string>>, columns: ImportColumns, max: number, defaultCc?: string): CheckedRows {
  const problems: CheckedRows['problems'] = { missing_phone: 0, invalid_phone: 0, excel_phone: 0, local_phone: 0 }
  const byPhone = new Map<string, ImportRow>()
  const preview: CheckedRows['preview'] = []
  let repeated = 0
  for (const r of rows) {
    const cell = (col: string) => (col ? String(r[col] ?? '').trim() : '')
    const typed = cell(columns.phone)
    const problem = phoneProblem(typed, defaultCc)
    const row = {
      phone: problem ? typed : normalizePhone(typed, defaultCc),
      name: cell(columns.name), email: cell(columns.email), tags: cell(columns.tags), vars: columns.vars.map(cell),
    }
    if (preview.length < 5) preview.push({ ...row, problem })
    if (problem) { problems[problem]++; continue }
    if (byPhone.delete(row.phone)) repeated++
    byPhone.set(row.phone, row)
  }
  const ready = Array.from(byPhone.values())
  return { ready: ready.slice(0, max), problems, repeated, over: Math.max(0, ready.length - max), preview }
}
