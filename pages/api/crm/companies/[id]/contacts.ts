import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, isUuid, str, uuidList } from '@/lib/insights/server'
import { linkContacts, setContactRole, unlinkContact } from '@/lib/crm-companies/server'
import { recordAccess } from '@/lib/governance/scope'

/**
 * POST   /api/crm/companies/:id/contacts { contact_ids: [], role? } → { linked } (a contact belongs to one company)
 * PATCH  /api/crm/companies/:id/contacts { contact_id, role } → { ok }
 * DELETE /api/crm/companies/:id/contacts?contact_id= → { ok }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_companies', methods: ['POST', 'PATCH', 'DELETE'] })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Company not found' })
  try {
    const { data: company } = await ctx.db.from('crm_companies').select('id').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
    if (!company) return res.status(404).json({ error: 'Company not found' })
    const access = await recordAccess(ctx.user)
    const b = bodyOf(req)
    if (req.method === 'POST') {
      const ids = uuidList(b.contact_ids, 500)
      if (!ids.length) return res.status(400).json({ error: 'contact_ids required', code: 'no_contacts' })
      return res.status(200).json({ linked: await linkContacts(ctx.db, ctx.ownerId, id, ids, typeof b.role === 'string' ? b.role : null, access) })
    }
    const contactId = req.method === 'PATCH' ? str(b.contact_id) : str(req.query.contact_id)
    if (!isUuid(contactId)) return res.status(400).json({ error: 'contact_id required' })
    if (req.method === 'PATCH') await setContactRole(ctx.db, ctx.ownerId, id, contactId, typeof b.role === 'string' ? b.role : null, access)
    else await unlinkContact(ctx.db, ctx.ownerId, id, contactId, access)
    return res.status(200).json({ ok: true })
  } catch (e) { return ibDbError(res, e, 'company contacts') }
}
