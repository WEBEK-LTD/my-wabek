// CSV downloads of long lists (audit trail, consent log), in parts: a request
// on the live server may only take seconds and answer a few MB. Server-only.
import type { NextApiRequest, NextApiResponse } from 'next'
import { newestAfter, nextAfter } from '../page-cursor'
import { toCsv } from './audit-logic'

export const EXPORT_MAX_ROWS = 100_000
const PAGE = 1000
const BUDGET_MS = 6000
const PART_CHARS = 3_500_000

type Rows = PromiseLike<{ data: unknown; error: unknown }>
interface Q { or(f: string): Q; lt(c: string, v: string): Q; order(c: string, o: { ascending: boolean }): Q; limit(n: number): Rows }

/**
 * Sends one part, newest rows first. More left → `X-Export-Next`: the next
 * request passes it as `cursor`, with `done` = rows so far. Only the first part
 * has the header line and the BOM, so the parts can simply be joined.
 * `X-Export-Truncated: 1` = the limit of rows was reached. Returns the rows
 * sent, or throws when they cannot be read.
 */
export async function sendCsvPart(
  req: NextApiRequest, res: NextApiResponse, columns: readonly string[], fileName: string, query: (select: string) => unknown,
): Promise<{ rows: number; first: boolean }> {
  const started = Date.now()
  let cursor = typeof req.query.cursor === 'string' ? req.query.cursor : ''
  const first = !cursor
  const done = first ? 0 : Math.max(0, parseInt(String(req.query.done || '0'), 10) || 0)
  const select = Array.from(new Set(['id', 'created_at', ...columns])).join(', ')
  let text = first ? toCsv([], columns) : ''
  let rows = 0
  let next: string | null = null
  do {
    const { data, error } = await newestAfter(query(select) as Q, 'created_at', cursor).limit(PAGE)
    if (error) throw error
    const page = (data || []) as Record<string, unknown>[]
    if (page.length) text += toCsv(page, columns, { header: false })
    rows += page.length
    next = nextAfter(page, 'created_at', PAGE)
    cursor = next || ''
  } while (next && done + rows < EXPORT_MAX_ROWS && text.length < PART_CHARS && Date.now() - started < BUDGET_MS)
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}-${new Date().toISOString().slice(0, 10)}.csv"`)
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Export-Rows', String(rows))
  if (next) res.setHeader(done + rows < EXPORT_MAX_ROWS ? 'X-Export-Next' : 'X-Export-Truncated', done + rows < EXPORT_MAX_ROWS ? next : '1')
  res.status(200).send(text)
  return { rows, first }
}
