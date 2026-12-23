import { withIbApi, publicCompany } from '@/lib/insights/v1'
import { isUuid } from '@/lib/insights/server'
import { company360, companyErrorStatus, updateCompany } from '@/lib/crm-companies/server'
import { apiRecordAccess } from '@/lib/governance/scope'

// GET    /api/v1/crm/companies/:id (crm:read) → { company, contacts: [{ id, name, phone, email, role }], rollups }
// PATCH  /api/v1/crm/companies/:id (crm:write) { any company field } → { company }
// DELETE /api/v1/crm/companies/:id (crm:write) → { ok }
export default withIbApi('b2b', 'allow_companies', ['GET', 'PATCH', 'DELETE'], async (req, res, ctx) => {
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Company not found', code: 'not_found' })
  if (req.method === 'GET') {
    const out = await company360(ctx.db, ctx.ownerId, id, await apiRecordAccess(ctx.auth))
    if (!out) return res.status(404).json({ error: 'Company not found', code: 'not_found' })
    return res.status(200).json({
      company: publicCompany(out.company as Record<string, unknown>),
      contacts: out.contacts.map(c => ({ id: c.id, name: c.name, phone: c.phone, email: c.email, role: c.company_role })),
      rollups: out.rollups,
    })
  }
  if (req.method === 'PATCH') {
    try { return res.status(200).json({ company: publicCompany(await updateCompany(ctx.db, ctx.ownerId, id, ctx.body) as Record<string, unknown>) }) } catch (e) {
      const m = companyErrorStatus(e); if (m) return res.status(m.status).json(m.body); throw e
    }
  }
  const { data, error } = await ctx.db.from('crm_companies').delete().eq('id', id).eq('user_id', ctx.ownerId).select('id').maybeSingle()
  if (error) throw error
  return data ? res.status(200).json({ ok: true }) : res.status(404).json({ error: 'Company not found', code: 'not_found' })
})
