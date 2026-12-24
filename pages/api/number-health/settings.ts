import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { requireMemberAccess } from '@/lib/auth'
import { nhAccess } from '@/lib/number-health/server/access'
import { loadSettings, saveSettings } from '@/lib/number-health/server/settings'
import { forgetBudget } from '@/lib/number-health/server/costs'

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const schema = z.object({
  alert_in_app: z.boolean().optional(),
  alert_email: z.boolean().optional(),
  alert_push: z.boolean().optional(),
  limit_alert_pct: z.number().int().min(50).max(100).optional(),
  web_score_alert: z.number().int().min(0).max(100).optional(),
  rules_enabled: z.boolean().optional(),
  rules: z.object({
    quiet_enabled: z.boolean().optional(),
    quiet_start: hhmm.optional(),
    quiet_end: hhmm.optional(),
    quiet_weekend_days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    ramadan_mode: z.enum(['off', 'auto', 'on']).optional(),
    ramadan_start: hhmm.optional(),
    ramadan_end: hhmm.optional(),
    ramadan_scope: z.enum(['muslim_countries', 'all']).optional(),
    default_tz: z.string().max(64).optional(),
  }).optional(),
  /** Goes with monthly_budget null: the person wants no budget. Without it a saved budget is never cleared. */
  no_budget: z.boolean().optional(),
  monthly_budget: z.number().min(0).max(10_000_000).nullable().optional(),
  budget_currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  budget_block: z.boolean().optional(),
  budget_alert_pct: z.number().int().min(10).max(100).optional(),
})

// GET / PUT /api/number-health/settings — alerts, send rules (quiet hours /
// Ramadan) and the monthly budget. Each part needs its plan feature to change.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'send_quality')
  if (!user) return
  let access
  try { access = await nhAccess(user.userId) } catch { return res.status(500).json({ error: 'Failed to load plan' }) }

  if (req.method === 'GET') {
    try { return res.status(200).json({ settings: await loadSettings(user.userId), access }) } catch { return res.status(500).json({ error: 'Failed to load settings' }) }
  }
  if (req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const parsed = schema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ error: 'Invalid settings', code: 'invalid', details: parsed.error.errors })
  const b = parsed.data
  const f = access.features
  const deny = (feature: string) => res.status(403).json({ error: 'Upgrade required', code: 'plan_feature', feature, upgrade_required: true })
  if ((b.rules || b.rules_enabled !== undefined) && !f.allow_send_rules) return deny('allow_send_rules')
  if ((b.monthly_budget !== undefined || b.budget_block !== undefined || b.budget_alert_pct !== undefined) && !f.allow_messaging_cost) return deny('allow_messaging_cost')
  if ((b.alert_email !== undefined || b.alert_push !== undefined || b.alert_in_app !== undefined || b.limit_alert_pct !== undefined || b.web_score_alert !== undefined) && !f.allow_number_health) return deny('allow_number_health')
  try {
    if (b.monthly_budget !== undefined && !b.monthly_budget && !b.no_budget && (await loadSettings(user.userId)).monthly_budget !== null) {
      return res.status(400).json({ error: 'Send no_budget: true to remove the monthly budget', code: 'budget_clear' })
    }
    const settings = await saveSettings(user.userId, b as never)
    forgetBudget(user.userId)
    return res.status(200).json({ settings, access })
  } catch (e) {
    console.error('[number-health/settings] save failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Failed to save settings', code: 'save_failed' })
  }
}
