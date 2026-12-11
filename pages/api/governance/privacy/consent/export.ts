import type { NextApiRequest, NextApiResponse } from 'next'
import { govFail, requireGov } from '@/lib/governance/server'
import { consentQuery, parseConsentFilter } from '@/lib/governance/consent-query'
import { CONSENT_CSV_COLUMNS, toCsv } from '@/lib/governance/audit-logic'
import { audit } from '@/lib/governance/audit'

// GET /api/governance/privacy/consent/export?…filters → CSV. Plan allow_audit_export (Business).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_audit_export', methods: ['GET'] })
  if (!c) return
  try {
    const f = parseConsentFilter(req.query as Record<string, unknown>)
    const rows: Record<string, unknown>[] = []
    for (let from = 0; from < 50000; from += 1000) {
      const { data, error } = await consentQuery(c.ownerId, f, CONSENT_CSV_COLUMNS.join(', ')).range(from, from + 999)
      if (error) return govFail(res, 'consent.export', error)
      rows.push(...((data || []) as unknown as Record<string, unknown>[]))
      if (!data || data.length < 1000) break
    }
    await audit(req, c.user, { action: 'export', entity_type: 'export', summary: `consent log (${rows.length} rows)` })
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="consent-log-${new Date().toISOString().slice(0, 10)}.csv"`)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).send(toCsv(rows, CONSENT_CSV_COLUMNS))
  } catch (e) {
    return govFail(res, 'consent.export', e)
  }
}
