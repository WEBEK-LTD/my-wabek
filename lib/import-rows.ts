// CSV imports of companies and custom object records — server side.
import { runLimited } from './contacts-query'
import { parseCsv } from './crm-companies/core'

export interface ImportResult {
  created: number
  updated: number
  /** `row` counts the rows of the file from 1, `field` is the label of the object's field. */
  skipped: Array<{ row: number; error: string; field?: string }>
}
export type DbError = { code?: string; message?: string }

const MAX_ROWS = 5000
/** Rows written together. */
export const IMPORT_BATCH = 500

/** The database refused the values of a row (SQLSTATE classes 22 and 23), as opposed to being unreachable or too slow. */
export const isRowError = (e: DbError) => /^2[23]/.test(e.code || '')

/** Body of an import request: a whole file { csv }, or a part of one { rows, first_row?, import_key? }. */
export function importBody(b: Record<string, unknown>) {
  const fromCsv = typeof b.csv === 'string'
  const all: unknown[] = fromCsv ? parseCsv(b.csv as string, Infinity) : Array.isArray(b.rows) ? b.rows : []
  const first = Number(b.first_row)
  return {
    fromCsv,
    rows: all.slice(0, MAX_ROWS).map(r => (r && typeof r === 'object' ? r : {}) as Record<string, unknown>),
    /** Rows after the first 5,000 of one request. */
    leftOut: Math.max(0, all.length - MAX_ROWS),
    firstRow: Number.isInteger(first) && first > 0 ? first : 1,
    /** Identifies the file, so that a part that is sent again adds nothing twice. */
    importKey: typeof b.import_key === 'string' && /^[0-9a-f]{64}$/.test(b.import_key) ? b.import_key : undefined,
  }
}

/**
 * Saves rows in one statement. When the database refuses it, they are saved one by one
 * and `refused` gets those that failed: one bad row does not hold back the others.
 */
export async function saveRows<T, D>(
  rows: T[], save: (rows: T[]) => PromiseLike<{ data: D[] | null; error: DbError | null }>, refused: (row: T, error: DbError) => void,
): Promise<D[]> {
  if (!rows.length) return []
  const all = await save(rows)
  if (!all.error) return all.data || []
  if (!isRowError(all.error)) throw all.error
  const saved: D[] = []
  await runLimited(rows, 10, async row => {
    const one = await save([row])
    if (!one.error) saved.push(...(one.data || []))
    else if (isRowError(one.error)) refused(row, one.error)
    else throw one.error
  })
  return saved
}
