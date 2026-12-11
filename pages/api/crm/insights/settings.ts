import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf } from '@/lib/insights/server'
import { loadInsightSettings, saveInsightSettings } from '@/lib/insights/settings'

// GET /api/crm/insights/settings → { settings }
// PUT /api/crm/insights/settings { auto_at_risk?, at_risk_threshold?, photo_mode?, photo_max_products?, photo_min_score? } → { settings }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'insights', { feature: ['allow_churn_forecast', 'allow_rfm', 'allow_photo_reco'], methods: ['GET', 'PUT'] })
  if (!ctx) return
  try {
    if (req.method === 'GET') return res.status(200).json({ settings: await loadInsightSettings(ctx.ownerId) })
    const b = bodyOf(req)
    if (b.photo_mode !== undefined && b.photo_mode !== 'off' && !ctx.plan.features.allow_photo_reco) {
      return res.status(403).json({ error: 'Your plan does not include this feature.', code: 'plan_feature', feature: 'allow_photo_reco', upgrade_required: true })
    }
    return res.status(200).json({ settings: await saveInsightSettings(ctx.ownerId, b) })
  } catch (e) { return ibDbError(res, e, 'insights settings') }
}
