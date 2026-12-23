import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { sendError } from '@/lib/integrations/api'
import { importAuth } from '@/lib/integrations/import-server'
import { readXlsx } from '@/lib/integrations/xlsx'

export const config = { api: { bodyParser: { sizeLimit: '8mb' } } }

// POST /api/integrations/import/parse { file_base64 } — first worksheet of an .xlsx → { headers, rows }.
// The import page now reads the file in the browser; this stays for pages opened before that.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const user = await importAuth(req, res, db, false)
  if (!user) return
  try {
    const buf = Buffer.from(String(req.body?.file_base64 || ''), 'base64')
    if (!buf.length || buf.length > 5 * 1024 * 1024) return res.status(400).json({ error: 'The file must be an .xlsx of 5 MB or less', code: 'invalid_file' })
    const sheet = await readXlsx(buf)
    if (!sheet) return res.status(400).json({ error: 'The file could not be read as Excel (.xlsx)', code: 'invalid_file' })
    return res.status(200).json(sheet)
  } catch (e) {
    return sendError(res, e, 'import.parse')
  }
}
