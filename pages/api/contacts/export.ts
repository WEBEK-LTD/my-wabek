import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { applyContactFilter, decodeCursor, encodeCursor, isUuid, parseContactFilter, scanContacts } from '@/lib/contacts-query'
import { EXPORT_SELECT, ExportContact, ExportSheet, exportFilename } from '@/lib/contacts-export'
import { audit } from '@/lib/governance/audit'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/contacts/export?format=csv|xlsx&search=&tags=a,b&status=active|blocked|opted_out&ids=uuid,uuid
 *
 * Read access is enough (team members with contacts=view may export). Rows
 * are read with keyset pagination (1000 per query) in the list order
 * (created_at desc, id desc): the same contacts the person sees in the list
 * (record access, branches).
 *
 * Function time and response size are limited (Netlify: ~10 s, 6 MB), so:
 *   - CSV is returned in parts of up to 25,000 rows. When more rows remain the
 *     response carries `X-Export-Next: <cursor>`; the client requests
 *     `&cursor=<cursor>&done=<rows so far>` and joins the parts (each part has
 *     its own header row; only the first has the UTF-8 BOM). 100,000 rows max.
 *   - XLSX is a single file of up to 50,000 rows.
 * Either one also stops early at the time budget; then `X-Export-Next` (CSV)
 * or `X-Export-Truncated: 1` (XLSX) is set.
 *
 * Response headers: X-Export-Rows (rows in this response), X-Export-Total
 * (matching contacts; first request only), X-Export-Next, X-Export-Truncated.
 */
export const config = { api: { responseLimit: '8mb' } }

const MAX_TOTAL = 100_000
const CSV_PART_ROWS = 25_000
const XLSX_MAX_ROWS = 50_000
const MAX_IDS = 500
const BUDGET_MS = Math.max(2000, Number(process.env.CONTACTS_EXPORT_BUDGET_MS) || 7000)

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'contacts')
  if (!user) return
  const db = supabaseAdmin()
  const started = Date.now()

  const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv'
  const filter = parseContactFilter(req.query as Record<string, unknown>)

  let ids: string[] | null = null
  if (typeof req.query.ids === 'string' && req.query.ids) {
    ids = Array.from(new Set(req.query.ids.split(',').map(s => s.trim()).filter(Boolean)))
    if (!ids.length || ids.some(i => !isUuid(i))) return res.status(400).json({ error: 'Invalid ids' })
    if (ids.length > MAX_IDS) return res.status(400).json({ error: `Too many ids (max ${MAX_IDS})` })
  }

  const cursor = format === 'csv' ? decodeCursor(req.query.cursor) : null
  if (format === 'csv' && req.query.cursor && !cursor) return res.status(400).json({ error: 'Invalid cursor' })
  const done = cursor ? Math.max(0, parseInt(String(req.query.done || '0'), 10) || 0) : 0
  const remaining = MAX_TOTAL - done
  if (remaining <= 0) return res.status(400).json({ error: `Export limit reached (${MAX_TOTAL})` })
  const max = Math.min(remaining, format === 'csv' ? CSV_PART_ROWS : XLSX_MAX_ROWS)

  const sheet = new ExportSheet()
  try {
    const access = await recordAccess(user)
    const countQuery = cursor ? null : applyAccess(applyContactFilter(
      db.from('contacts').select('id', { count: 'exact', head: true }), user.userId, filter, { ids },
    ), access, 'contact')
    const [scan, counted] = await Promise.all([
      scanContacts<ExportContact>(db, user.userId, filter, {
        select: EXPORT_SELECT, ids, after: cursor, max, deadline: started + BUDGET_MS,
        where: q => applyAccess(q, access, 'contact'),
        onRows: rows => { sheet.add(rows) },
      }),
      countQuery,
    ])
    if (counted?.error) throw new Error(counted.error.message)

    const rows = sheet.rows.length
    if (!cursor) await audit(req, user, { action: 'export', entity_type: 'export', summary: `contacts (${format}, ${rows} rows)` })
    const hasMore = !!scan.next && done + rows < MAX_TOTAL
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Export-Rows', String(rows))
    if (counted) res.setHeader('X-Export-Total', String(counted.count ?? rows))

    if (format === 'csv') {
      if (hasMore && scan.next) res.setHeader('X-Export-Next', encodeCursor({ created_at: scan.next.c, id: scan.next.i }))
      else if (scan.next) res.setHeader('X-Export-Truncated', '1')
      const body = (cursor ? '' : '﻿') + sheet.toCSV()
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="${exportFilename('csv')}"`)
      return res.status(200).send(body)
    }

    if (scan.next) res.setHeader('X-Export-Truncated', '1')
    const buf = await sheet.toXLSX()
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${exportFilename('xlsx')}"`)
    res.setHeader('Content-Length', String(buf.length))
    return res.status(200).send(buf)
  } catch (err) {
    console.error('[contacts] export error:', (err as Error).message)
    return res.status(500).json({ error: 'Export failed' })
  }
}
