// GET /api/admin/trial — trial settings, plans, stats and recent trials.
// PUT /api/admin/trial { enabled, days, plan_id } — saved in system_settings 'platform_trial'.
// Sign-up reads the setting fresh (lib/platform-growth/trial/server loadTrialSettings), so a change applies at once.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods, dbFail, fail } from '@/lib/platform-growth/http'
import { MAX_TRIAL_DAYS, MIN_TRIAL_DAYS, pickTrialPlan, sanitizeTrialSettings } from '@/lib/platform-growth/trial/core'
import { activePlans, loadTrialSettings, saveTrialSettings, trialAdminOverview } from '@/lib/platform-growth/trial/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'PUT'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  try {
    const plans = (await activePlans(db)).filter(p => p.is_active !== false && Number(p.price_monthly) > 0 && !/^free$/i.test(String(p.name || '')))
    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      if (b.days !== undefined && (!Number.isInteger(Number(b.days)) || Number(b.days) < MIN_TRIAL_DAYS || Number(b.days) > MAX_TRIAL_DAYS)) {
        return fail(res, 400, 'invalid_days', `days must be between ${MIN_TRIAL_DAYS} and ${MAX_TRIAL_DAYS}`)
      }
      if (b.plan_id !== undefined && b.plan_id !== null && !plans.some(p => p.id === b.plan_id)) return fail(res, 400, 'invalid_plan', 'Choose an active paid plan')
      const next = sanitizeTrialSettings(b, await loadTrialSettings(db))
      if (next.enabled && !pickTrialPlan(plans as { id: string; price_monthly: unknown; is_active: unknown; name: unknown }[], next.plan_id)) {
        return fail(res, 400, 'no_paid_plan', 'There is no active paid plan to offer as a trial')
      }
      await saveTrialSettings(db, next, admin.userId)
      await logAction({ userId: admin.userId, action: 'admin_trial_settings', details: { ...next }, ipAddress: getClientIp(req) })
    }
    const settings = await loadTrialSettings(db)
    const overview = await trialAdminOverview(db)
    const effective = pickTrialPlan(plans as { id: string; price_monthly: unknown; is_active: unknown; name: unknown }[], settings.plan_id)
    return res.status(200).json({
      settings,
      plans: plans.map(p => ({ id: p.id, name: p.name, price_monthly: Number(p.price_monthly) })),
      effective_plan: effective ? { id: effective.id, name: effective.name } : null,
      ...overview,
    })
  } catch (e) {
    return dbFail(res, 'admin trial', e as { message?: string; code?: string })
  }
}
