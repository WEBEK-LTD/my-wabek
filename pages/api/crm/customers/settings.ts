import type { NextApiRequest, NextApiResponse } from 'next'
import { DEFAULT_SCORE_RULES, sanitizeScoreRules } from '@/lib/crm/core'
import { loadScoreRules } from '@/lib/crm/score'
import { crmDbError, requireCrm } from '@/lib/crm/server'

/**
 * GET /api/crm/customers/settings → { scoring, defaults, plan }
 * PUT /api/crm/customers/settings { scoring } (Pro: lead scoring) → { scoring }
 *   Scores are recalculated with the new rules as contacts are viewed / active, the others in the background.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res, req.method === 'PUT' ? { feature: 'allow_lead_scoring' } : {})
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      return res.status(200).json({ scoring: await loadScoreRules(ctx.db, ctx.ownerId), defaults: DEFAULT_SCORE_RULES, plan: ctx.plan })
    }
    const scoring = sanitizeScoreRules((req.body || {}).scoring)
    const { error } = await ctx.db.from('crm_settings').upsert({ user_id: ctx.ownerId, scoring, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    if (error) return crmDbError(res, error, 'settings save')
    // Every score is recalculated with the new rules: on its next refresh, else by the runner (lib/crm/runner.ts).
    const reset = await ctx.db.from('contacts').update({ lead_score_updated_at: null }).eq('user_id', ctx.ownerId).not('lead_score_updated_at', 'is', null)
    if (reset.error) return crmDbError(res, reset.error, 'settings: scores to recalculate')
    return res.status(200).json({ scoring })
  } catch (e) {
    return crmDbError(res, e, 'settings')
  }
}
