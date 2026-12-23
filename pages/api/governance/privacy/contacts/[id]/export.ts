import type { NextApiRequest, NextApiResponse } from 'next'
import { govFail, isUuid, requireGov } from '@/lib/governance/server'
import { collectContactData, contactExportZip, logPrivacyRequest } from '@/lib/governance/dsr'
import { maskPhone } from '@/lib/governance/privacy-logic'
import { audit } from '@/lib/governance/audit'

export const config = { maxDuration: 26 }

// GET /api/governance/privacy/contacts/:id/export → .zip of everything stored about the contact (access request).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_privacy_center', write: true, methods: ['GET'] })
  if (!c) return
  const id = req.query.id
  if (!isUuid(id)) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
  try {
    const data = await collectContactData(c.ownerId, id)
    if (!data.contact) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    const zip = contactExportZip({ ...data, contact: data.contact }, { account: c.ownerId, generatedAt: new Date().toISOString() })
    const label = maskPhone(String(data.contact.phone || ''))
    await logPrivacyRequest({ ownerId: c.ownerId, contactId: id, label, kind: 'export', by: c.actorId, details: { counts: Object.fromEntries(Object.entries(data.tables).map(([k, v]) => [k, v.length])) } })
    await audit(req, c.user, { action: 'export', entity_type: 'privacy', entity_id: id, summary: `data export ${label}` })
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', `attachment; filename="contact-data-${id.slice(0, 8)}.zip"`)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).send(zip)
  } catch (e) {
    return govFail(res, 'privacy.export', e)
  }
}
