import { withIbApi } from '@/lib/insights/v1'
import { isUuid, str, uuidList } from '@/lib/insights/server'
import { linkContacts, unlinkContact } from '@/lib/crm-companies/server'
import { apiRecordAccess } from '@/lib/governance/scope'

// POST   /api/v1/crm/companies/:id/contacts (crm:write) { contact_ids: [] (≤ 500), role? } → { linked }
// DELETE /api/v1/crm/companies/:id/contacts?contact_id= (crm:write) → { ok }
export default withIbApi('b2b', 'allow_companies', ['POST', 'DELETE'], async (req, res, ctx) => {
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Company not found', code: 'not_found' })
  const { data: company } = await ctx.db.from('crm_companies').select('id').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
  if (!company) return res.status(404).json({ error: 'Company not found', code: 'not_found' })
  const access = await apiRecordAccess(ctx.auth)
  if (req.method === 'POST') {
    const ids = uuidList(ctx.body.contact_ids, 500)
    if (!ids.length) return res.status(400).json({ error: 'contact_ids required', code: 'validation_error' })
    return res.status(200).json({ linked: await linkContacts(ctx.db, ctx.ownerId, id, ids, typeof ctx.body.role === 'string' ? ctx.body.role : null, access) })
  }
  const contactId = str(req.query.contact_id)
  if (!isUuid(contactId)) return res.status(400).json({ error: 'contact_id required', code: 'validation_error' })
  await unlinkContact(ctx.db, ctx.ownerId, id, contactId, access)
  return res.status(200).json({ ok: true })
})
