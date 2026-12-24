import { withIbApi, publicCompany } from '@/lib/insights/v1'
import { paging, str } from '@/lib/insights/server'
import { companyErrorStatus, createCompany, listCompanies, updateCompany } from '@/lib/crm-companies/server'
import { normalizeDomain } from '@/lib/crm-companies/core'
import { apiRecordAccess } from '@/lib/governance/scope'

// GET  /api/v1/crm/companies?search&industry&size&domain&page&limit (crm:read) → { companies, total, page, limit }
// POST /api/v1/crm/companies { name*, domain?, website?, industry?, size?, phone?, address?, tags?, notes?, upsert? } (crm:write)
//      → 201 { company } | with upsert=true an existing domain is updated → 200 { company, updated: true }
export default withIbApi('b2b', 'allow_companies', ['GET', 'POST'], async (req, res, ctx) => {
  if (req.method === 'GET') {
    const q = req.query as Record<string, unknown>
    const domain = normalizeDomain(str(q.domain))
    if (domain) {
      const { data, error } = await ctx.db.from('crm_companies').select('*').eq('user_id', ctx.ownerId).eq('domain', domain).limit(1)
      if (error) throw error
      return res.status(200).json({ companies: (data || []).map(publicCompany), total: data?.length || 0, page: 1, limit: 1 })
    }
    const { page, limit, from, to } = paging(q, 50, 200)
    const out = await listCompanies(ctx.db, ctx.ownerId, { search: str(q.search), industry: str(q.industry), size: str(q.size), sort: str(q.sort), from, to }, await apiRecordAccess(ctx.auth))
    return res.status(200).json({ companies: out.companies.map(c => publicCompany(c as Record<string, unknown>)), total: out.total, page, limit })
  }
  try {
    return res.status(201).json({ company: publicCompany(await createCompany(ctx.db, ctx.ownerId, ctx.actorId, ctx.plan, ctx.body, 'api') as Record<string, unknown>) })
  } catch (e) {
    const m = companyErrorStatus(e)
    if (m?.body.code === 'duplicate_domain' && ctx.body.upsert === true) {
      const id = (m.body.existing as { id?: string } | undefined)?.id
      if (id) {
        const { upsert: _u, ...patch } = ctx.body
        void _u
        return res.status(200).json({ company: publicCompany(await updateCompany(ctx.db, ctx.ownerId, id, patch) as Record<string, unknown>), updated: true })
      }
    }
    if (m) return res.status(m.status).json(m.body)
    throw e
  }
})
