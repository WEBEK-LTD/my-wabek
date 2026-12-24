import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError } from '@/lib/insights/server'
import { latestRun } from '@/lib/insights/compute'
import { loadInsightSettings } from '@/lib/insights/settings'
import { photosThisMonth } from '@/lib/insights/photo'
import { isMissingDbObject } from '@/lib/db-compat'
import { memberCan } from '@/lib/auth'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/crm/insights/overview → {
 *   run: latest crm_insight_runs row | null (forecast, segments, stats),
 *   settings, features: { churn, rfm, photo }, photo_usage: { used, limit },
 *   no_show: upcoming appointments with the highest no-show risk (lib/appointments, rule-based)
 * }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'insights', { feature: ['allow_churn_forecast', 'allow_rfm', 'allow_photo_reco'], methods: ['GET'] })
  if (!ctx) return
  try {
    const [run, settings, used] = await Promise.all([latestRun(ctx.ownerId), loadInsightSettings(ctx.ownerId), photosThisMonth(ctx.db, ctx.ownerId)])
    // #95: the no-show risk lib/appointments already stores per appointment.
    let noShow: unknown[] = []
    const { data: appts, error: apErr } = await applyAccess(ctx.db.from('appointments')
      .select('id, customer_name, customer_phone, contact_id, starts_at, status, risk_score, deposit_status, customer_confirmed_at, service:appointment_services(name)')
      .eq('user_id', ctx.ownerId).in('status', ['pending', 'confirmed']).gte('starts_at', new Date().toISOString())
      .lte('starts_at', new Date(Date.now() + 14 * 86_400_000).toISOString()), await recordAccess(ctx.user), 'appointment')
      .order('risk_score', { ascending: false }).order('starts_at', { ascending: true }).limit(8)
    if (apErr && !isMissingDbObject(apErr)) throw apErr
    noShow = appts || []
    return res.status(200).json({
      run, settings,
      features: { churn: ctx.plan.features.allow_churn_forecast, rfm: ctx.plan.features.allow_rfm, photo: ctx.plan.features.allow_photo_reco },
      photo_usage: { used, limit: ctx.plan.limits.max_photo_reco_month },
      no_show: noShow,
      can_edit: memberCan(ctx.user, 'insights', 'POST'),
    })
  } catch (e) { return ibDbError(res, e, 'insights overview') }
}
