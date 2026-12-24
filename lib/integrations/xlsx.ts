// The first sheet of an .xlsx file as rows of text. Runs in the browser: a file near the
// 5 MB limit is too large to be sent to the server as text.
import { MAX_IMPORT_ROWS } from './import'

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

/** null when the file is not a readable .xlsx workbook. */
export async function readXlsx(file: Uint8Array): Promise<{ headers: string[]; rows: Record<string, string>[]; truncated: boolean } | null> {
  if (file[0] !== 0x50 || file[1] !== 0x4b) return null // "PK": every .xlsx is a zip
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(file as unknown as ArrayBuffer) } catch { return null }
  const ws = wb.worksheets[0]
  if (!ws) return null
  const headers: string[] = []
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => {
    const name = cellText(cell.value).trim() || `Column ${col}`
    headers[col - 1] = headers.includes(name) ? `${name}_${col}` : name
  })
  const rows: Record<string, string>[] = []
  for (let r = 2; r <= ws.rowCount && rows.length < MAX_IMPORT_ROWS; r++) {
    const row = ws.getRow(r)
    const obj: Record<string, string> = {}
    let any = false
    headers.forEach((h, i) => { const v = cellText(row.getCell(i + 1).value).trim(); obj[h] = v; if (v) any = true })
    if (any) rows.push(obj)
  }
  return { headers: headers.filter(Boolean), rows, truncated: ws.rowCount - 1 > MAX_IMPORT_ROWS }
}
