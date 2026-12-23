import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, isUuid, str } from '@/lib/insights/server'
import { setDealCompany } from '@/lib/crm-companies/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

/**
 * GET    /api/crm/companies/:id/deals?search= → { deals } open deals not linked to a company (to attach)
 * POST   /api/crm/companies/:id/deals { deal_id } → { ok }
 * DELETE /api/crm/companies/:id/deals?deal_id= → { ok }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_companies', methods: ['GET', 'POST', 'DELETE'] })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Company not found' })
  try {
    const { data: company } = await ctx.db.from('crm_companies').select('id').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
    if (!company) return res.status(404).json({ error: 'Company not found' })
    const access = await recordAccess(ctx.user)
    if (req.method === 'GET') {
      let q = applyAccess(ctx.db.from('crm_deals').select('id, title, value, currency, status').eq('user_id', ctx.ownerId).is('company_id', null).eq('status', 'open'), access, 'deal')
      const s = str(req.query.search).replace(/[%_*\\(),."]/g, ' ').trim()
      if (s) q = q.ilike('title', `%${s}%`)
      const { data, error } = await q.order('updated_at', { ascending: false }).limit(30)
      if (error) throw error
      return res.status(200).json({ deals: data || [] })
    }
    const dealId = req.method === 'POST' ? str(bodyOf(req).deal_id) : str(req.query.deal_id)
    if (!isUuid(dealId)) return res.status(400).json({ error: 'deal_id required' })
    const ok = await setDealCompany(ctx.db, ctx.ownerId, dealId, req.method === 'POST' ? id : null, access)
    if (!ok) return res.status(404).json({ error: 'Deal not found' })
    return res.status(200).json({ ok: true })
  } catch (e) { return ibDbError(res, e, 'company deals') }
}
