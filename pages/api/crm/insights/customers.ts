import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, paging, str, likeTerm } from '@/lib/insights/server'
import { toLatinDigits } from '@/lib/bot-text'
import { isRfmSegment } from '@/lib/insights/core'
import { applyBranch } from '@/lib/crm-branches/scope'
import { applyContactAccess, recordAccess } from '@/lib/governance/scope'
import { totalPastEnd } from '@/lib/contacts-query'

/**
 * GET /api/crm/insights/customers — customers with their insight row.
 *   ?view=at_risk (churn level medium/high, riskiest first) | all
 *   &segment=<rfm segment> &level=low|medium|high &search=
 *   &sort=risk|clv|revenue|recency|orders &branch=<uuid|none> &page &limit (≤ 100)
 * → { customers: [{ ...insight, contact: { id, name, phone, lifecycle_stage, branch_id, company_id } }], total, page, limit }
 */
const SORTS: Record<string, [string, boolean]> = {
  risk: ['churn_risk', false], clv: ['clv_predicted', false], revenue: ['revenue', false], recency: ['recency_days', true], orders: ['orders_count', false],
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'insights', { feature: ['allow_churn_forecast', 'allow_rfm'], methods: ['GET'] })
  if (!ctx) return
  const q = req.query as Record<string, unknown>
  const { page, limit, from, to } = paging(q, 25, 100)
  const view = str(q.view)
  const segment = str(q.segment)
  const level = str(q.level)
  const search = likeTerm(str(q.search))
  const sortKey = SORTS[str(q.sort)] ? str(q.sort) : view === 'at_risk' ? 'risk' : 'clv'
  try {
    let query = ctx.db.from('crm_customer_insights')
      .select('*, contact:contacts!inner(id, name, phone, email, lifecycle_stage, branch_id, company_id, opted_out, is_blocked)', { count: 'exact' })
      .eq('user_id', ctx.ownerId)
    if (view === 'at_risk') {
      if (!ctx.plan.features.allow_churn_forecast) return res.status(403).json({ error: 'Your plan does not include this feature.', code: 'plan_feature', feature: 'allow_churn_forecast', upgrade_required: true })
      query = query.in('churn_level', ['medium', 'high'])
    }
    if (isRfmSegment(segment)) query = query.eq('rfm_segment', segment)
    if (level === 'low' || level === 'medium' || level === 'high') query = query.eq('churn_level', level)
    if (search) {
      // Numbers are searched only when the text is one: "Ali 2" is a name.
      const number = /^\+?[\d\s()-]+$/.test(toLatinDigits(str(q.search)).trim()) ? toLatinDigits(search).replace(/\D/g, '') : ''
      query = query.or(`name.ilike.%${search}%${number ? `,phone.ilike.%${number}%` : ''}`, { referencedTable: 'contact' })
    }
    const branch = str(q.branch)
    query = applyBranch(query, null, branch === 'none' || /^[0-9a-f-]{36}$/i.test(branch) ? branch : null, 'contact.branch_id')
    query = applyContactAccess(query, await recordAccess(ctx.user), 'contact')
    const [col, asc] = SORTS[sortKey]
    const { data, error, count } = await query.order(col, { ascending: asc }).order('contact_id').range(from, to)
    const past = totalPastEnd(error)
    if (past !== null) return res.status(200).json({ customers: [], total: past, page, limit })
    if (error) throw error
    return res.status(200).json({ customers: data || [], total: count || 0, page, limit })
  } catch (e) { return ibDbError(res, e, 'insights customers') }
}
