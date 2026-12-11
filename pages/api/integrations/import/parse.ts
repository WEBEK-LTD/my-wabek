import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { sendError } from '@/lib/integrations/api'
import { importAuth } from '@/lib/integrations/import-server'
import { MAX_IMPORT_ROWS } from '@/lib/integrations/import'

export const config = { api: { bodyParser: { sizeLimit: '8mb' } } }

function cellText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'object') {
    const o = v as { text?: unknown; result?: unknown; richText?: { text: string }[]; hyperlink?: string }
    if (Array.isArray(o.richText)) return o.richText.map(r => r.text).join('')
    if (o.text !== undefined) return String(o.text)
    if (o.result !== undefined) return String(o.result)
    return ''
  }
  return String(v)
}

// POST /api/integrations/import/parse { file_base64 } — first worksheet of an .xlsx → { headers, rows }.
// (CSV files are parsed in the browser.)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const user = await importAuth(req, res, db, false)
  if (!user) return
  try {
    const b64 = String(req.body?.file_base64 || '')
    const buf = Buffer.from(b64, 'base64')
    if (!buf.length || buf.length > 5 * 1024 * 1024) return res.status(400).json({ error: 'The file must be an .xlsx of 5 MB or less', code: 'invalid_file' })
    if (buf.subarray(0, 2).toString('latin1') !== 'PK') return res.status(400).json({ error: 'Not an Excel (.xlsx) file', code: 'invalid_file' })
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf as unknown as ArrayBuffer)
    const ws = wb.worksheets[0]
    if (!ws) return res.status(400).json({ error: 'The workbook has no sheet', code: 'invalid_file' })
    const headers: string[] = []
    ws.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => { headers[col - 1] = cellText(cell.value).trim() || `Column ${col}` })
    const rows: Record<string, string>[] = []
    for (let r = 2; r <= ws.rowCount && rows.length < MAX_IMPORT_ROWS; r++) {
      const row = ws.getRow(r)
      const obj: Record<string, string> = {}
      let any = false
      headers.forEach((h, i) => { const v = cellText(row.getCell(i + 1).value).trim(); obj[h] = v; if (v) any = true })
      if (any) rows.push(obj)
    }
    return res.status(200).json({ headers: headers.filter(Boolean), rows, truncated: ws.rowCount - 1 > MAX_IMPORT_ROWS })
  } catch (e) {
    if ((e as Error)?.message?.match(/zip|end of central|corrupt/i)) return res.status(400).json({ error: 'The file could not be read', code: 'invalid_file' })
    return sendError(res, e, 'import.parse')
  }
}
