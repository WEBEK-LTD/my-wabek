import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, paging, str } from '@/lib/insights/server'
import { createCompany, companyErrorStatus, listCompanies } from '@/lib/crm-companies/server'
import { recordAccess } from '@/lib/governance/scope'

/**
 * GET  /api/crm/companies?search&industry&size&owner=<uuid|none|me>&sort=updated|name|created&page&limit (≤ 200)
 *      → { companies: [{ ...company, contacts_count, deals_count }], total, page, limit, industries }
 * POST /api/crm/companies { name*, domain?, website?, industry?, size?, phone?, address?, owner_id?, tags?, notes? }
 *      → 201 { company } | 409 duplicate_domain { existing: { id, name } } | 403 plan_limit
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_companies', methods: ['GET', 'POST'] })
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      const q = req.query as Record<string, unknown>
      const { page, limit, from, to } = paging(q, 50, 200)
      const owner = str(q.owner) === 'me' ? ctx.actorId : str(q.owner)
      const out = await listCompanies(ctx.db, ctx.ownerId, { search: str(q.search), industry: str(q.industry), size: str(q.size), owner, sort: str(q.sort), from, to }, await recordAccess(ctx.user))
      const { data: inds } = await ctx.db.from('crm_companies').select('industry').eq('user_id', ctx.ownerId).not('industry', 'is', null).limit(1000)
      const industries = Array.from(new Set((inds || []).map(r => r.industry as string))).sort().slice(0, 100)
      return res.status(200).json({ ...out, page, limit, industries, max: ctx.plan.limits.max_companies })
    }
    const company = await createCompany(ctx.db, ctx.ownerId, ctx.actorId, ctx.plan, bodyOf(req))
    return res.status(201).json({ company })
  } catch (e) {
    const m = companyErrorStatus(e)
    if (m) return res.status(m.status).json(m.body)
    return ibDbError(res, e, 'companies')
  }
}
