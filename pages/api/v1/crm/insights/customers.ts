import { withIbApi } from '@/lib/insights/v1'
import { isUuid, paging, str } from '@/lib/insights/server'
import { isRfmSegment, RFM_SEGMENTS } from '@/lib/insights/core'
import { apiRecordAccess, applyContactAccess, innerContact } from '@/lib/governance/scope'
import { refuseParams } from '@/lib/api-params'

// GET /api/v1/crm/insights/customers?contact_id | ?segment&level=low|medium|high&sort=risk|clv&page&limit (crm:read)
// → { customers: [{ contact_id, phone, rfm_segment, r, f, m, orders, revenue, clv_historical, clv_predicted, churn_risk, churn_level, churn_drivers, computed_at }], total }
export default withIbApi('insights', ['allow_churn_forecast', 'allow_rfm'], ['GET'], async (req, res, ctx) => {
  const q = req.query as Record<string, unknown>
  if (refuseParams(res, q, { contact_id: 'uuid', segment: RFM_SEGMENTS, level: ['low', 'medium', 'high'], sort: ['risk', 'clv'] })) return
  const { page, limit, from, to } = paging(q, 50, 200)
  const access = await apiRecordAccess(ctx.auth)
  let query = applyContactAccess(ctx.db.from('crm_customer_insights').select(innerContact('*, contact:contacts(phone)', access), { count: 'exact' }).eq('user_id', ctx.ownerId), access, 'contact')
  if (isUuid(str(q.contact_id))) query = query.eq('contact_id', str(q.contact_id))
  if (isRfmSegment(str(q.segment))) query = query.eq('rfm_segment', str(q.segment))
  if (['low', 'medium', 'high'].includes(str(q.level))) query = query.eq('churn_level', str(q.level))
  const { data, error, count } = await query.order(str(q.sort) === 'risk' ? 'churn_risk' : 'clv_predicted', { ascending: false }).order('contact_id').range(from, to)
  if (error) throw error
  const churn = ctx.plan.features.allow_churn_forecast
  return res.status(200).json({
    customers: ((data || []) as any[]).map(r => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
      contact_id: r.contact_id, phone: (r.contact as { phone?: string } | null)?.phone ?? null, rfm_segment: r.rfm_segment, r: r.r_score, f: r.f_score, m: r.m_score,
      orders: r.orders_count, revenue: Number(r.revenue), clv_historical: Number(r.clv_historical), clv_predicted: Number(r.clv_predicted),
      ...(churn ? { churn_risk: r.churn_risk, churn_level: r.churn_level, churn_drivers: r.churn_drivers } : {}), computed_at: r.computed_at,
    })),
    total: count || 0, page, limit,
  })
})
