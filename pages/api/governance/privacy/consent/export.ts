import type { NextApiRequest, NextApiResponse } from 'next'
import { govFail, requireGov } from '@/lib/governance/server'
import { consentFilter, consentQuery } from '@/lib/governance/consent-query'
import { CONSENT_CSV_COLUMNS } from '@/lib/governance/audit-logic'
import { sendCsvPart } from '@/lib/governance/csv-export'
import { audit } from '@/lib/governance/audit'

// GET /api/governance/privacy/consent/export?…filters → CSV in parts (lib/governance/csv-export.ts). Plan allow_audit_export (Business).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_audit_export', methods: ['GET'] })
  if (!c) return
  try {
    const f = await consentFilter(c.ownerId, req.query as Record<string, unknown>)
    const { rows, first } = await sendCsvPart(req, res, CONSENT_CSV_COLUMNS, 'consent-log', select => consentQuery(c.ownerId, f, select))
    if (first) await audit(req, c.user, { action: 'export', entity_type: 'export', summary: `consent log (${rows}${res.getHeader('X-Export-Next') ? '+' : ''} rows)` })
  } catch (e) {
    return govFail(res, 'consent.export', e)
  }
}
