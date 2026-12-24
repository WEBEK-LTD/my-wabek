import type { NextApiRequest, NextApiResponse } from 'next'
import { requireLeadCapture, sendError } from '@/lib/lead-capture/server'
import { exportFileName, parseExportFilter, submissionsCsv } from '@/lib/lead-capture/export'
import { loadExport } from '@/lib/lead-capture/export-server'
import { audit } from '@/lib/governance/audit'
import { recordAccess } from '@/lib/governance/scope'

export const config = { api: { responseLimit: '8mb' } }

/**
 * GET /api/lead-capture/export?forms=<id,id>&from=YYYY-MM-DD&to=YYYY-MM-DD → text/csv
 * Lead form submissions (all forms when `forms` is left out), newest first,
 * up to 20,000 rows (X-Export-Truncated: 1 beyond). Plan allow_lead_forms,
 * team section "lead_capture" (view).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireLeadCapture(req, res, { feature: 'allow_lead_forms' })
  if (!ctx) return
  const p = parseExportFilter(req.query as Record<string, unknown>)
  if (!p.ok) return res.status(400).json({ error: p.error, code: p.code })
  try {
    const r = await loadExport(ctx.db, ctx.userId, p.filter, await recordAccess(ctx.user))
    if ('missing' in r) return res.status(404).json({ error: 'Form not found', code: 'not_found', forms: r.missing })
    await audit(req, ctx.user, { action: 'export', entity_type: 'export', summary: `lead form submissions (csv, ${r.rows.length} rows, ${p.filter.formIds.length || 'all'} forms)` })
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${exportFileName(p.filter)}"`)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Export-Rows', String(r.rows.length))
    if (r.truncated) res.setHeader('X-Export-Truncated', '1')
    return res.status(200).send(submissionsCsv(r.forms, r.rows))
  } catch (e) {
    return sendError(res, e)
  }
}
