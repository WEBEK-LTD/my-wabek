import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth } from '@/lib/lead-capture/api-v1'
import { sendError } from '@/lib/lead-capture/server'
import { exportFileName, parseExportFilter, submissionsCsv } from '@/lib/lead-capture/export'
import { loadExport } from '@/lib/lead-capture/export-server'
import { apiRecordAccess } from '@/lib/governance/scope'

export const config = { api: { responseLimit: '8mb' } }

/**
 * GET /api/v1/lead-forms/export?forms=<id,id>&from=YYYY-MM-DD&to=YYYY-MM-DD   (contacts:read)
 *   → text/csv of the submissions (all forms when `forms` is left out), newest
 *     first, up to 20,000 rows (header X-Export-Truncated: 1 when cut).
 *   &format=json → { submissions, truncated } with the same filter.
 * Plan allow_lead_forms; member-created keys need the lead_capture section.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  const p = parseExportFilter(req.query as Record<string, unknown>)
  if (!p.ok) return res.status(400).json({ error: p.error, code: p.code })
  try {
    const r = await loadExport(ctx.db, ctx.userId, p.filter, await apiRecordAccess(ctx.auth))
    if ('missing' in r) return res.status(404).json({ error: 'Form not found', code: 'not_found', forms: r.missing })
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Export-Rows', String(r.rows.length))
    if (r.truncated) res.setHeader('X-Export-Truncated', '1')
    if (req.query.format === 'json') {
      return res.status(200).json({
        submissions: r.rows.map(s => ({ ...s, contact: s.contacts || null, contacts: undefined })),
        truncated: r.truncated,
      })
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${exportFileName(p.filter)}"`)
    return res.status(200).send(submissionsCsv(r.forms, r.rows))
  } catch (e) {
    return sendError(res, e)
  }
}
