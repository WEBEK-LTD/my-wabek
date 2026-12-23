import type { NextApiRequest, NextApiResponse } from 'next'
import { govFail, requireGov } from '@/lib/governance/server'
import { auditFilter, auditQuery } from '@/lib/governance/audit-query'
import { AUDIT_CSV_COLUMNS } from '@/lib/governance/audit-logic'
import { sendCsvPart } from '@/lib/governance/csv-export'
import { audit } from '@/lib/governance/audit'

// GET /api/governance/audit/export?…same filters → CSV in parts (lib/governance/csv-export.ts). Plan allow_audit_export (Business).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_audit_export', methods: ['GET'] })
  if (!c) return
  try {
    const f = await auditFilter(c.ownerId, req.query as Record<string, unknown>)
    const { rows, first } = await sendCsvPart(req, res, AUDIT_CSV_COLUMNS, 'audit-trail', select => auditQuery(c.ownerId, f, select))
    if (first) await audit(req, c.user, { action: 'export', entity_type: 'export', summary: `audit trail (${rows}${res.getHeader('X-Export-Next') ? '+' : ''} rows)` })
  } catch (e) {
    return govFail(res, 'audit.export', e)
  }
}
