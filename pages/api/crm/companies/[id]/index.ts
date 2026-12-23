import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, isUuid } from '@/lib/insights/server'
import { company360, companyErrorStatus, updateCompany } from '@/lib/crm-companies/server'
import { recordAccess } from '@/lib/governance/scope'

/**
 * GET    /api/crm/companies/:id → { company, contacts, deals, orders, tickets, records, suggestions, rollups }
 * PATCH  /api/crm/companies/:id { any company field } → { company }
 * DELETE /api/crm/companies/:id → { ok } (contacts and deals keep existing, unlinked)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_companies', methods: ['GET', 'PATCH', 'DELETE'] })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Company not found' })
  try {
    if (req.method === 'GET') {
      const out = await company360(ctx.db, ctx.ownerId, id, await recordAccess(ctx.user))
      if (!out) return res.status(404).json({ error: 'Company not found' })
      return res.status(200).json(out)
    }
    if (req.method === 'PATCH') return res.status(200).json({ company: await updateCompany(ctx.db, ctx.ownerId, id, bodyOf(req)) })
    const { data, error } = await ctx.db.from('crm_companies').delete().eq('id', id).eq('user_id', ctx.ownerId).select('id').maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Company not found' })
    return res.status(200).json({ ok: true })
  } catch (e) {
    const m = companyErrorStatus(e)
    if (m) return res.status(m.status).json(m.body)
    return ibDbError(res, e, 'company')
  }
}
