import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { PACK_LIST, packLang, packSummary } from '@/lib/onboarding/packs'
import { getOnboardingPlan } from '@/lib/onboarding/plan'

// GET /api/onboarding/templates?lang= → every industry pack (card summary) + install status of the account
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'onboarding')
  if (!user) return
  const lang = packLang(req.query.lang)
  try {
    const db = supabaseAdmin()
    const [installs, plan] = await Promise.all([
      db.from('template_pack_installs').select('pack_id, status, language, installed_at, uninstalled_at, summary').eq('user_id', user.userId),
      getOnboardingPlan(user.userId),
    ])
    const migrated = !(installs.error && isMissingDbObject(installs.error))
    if (installs.error && migrated) throw installs.error
    const byId = new Map(((installs.data || []) as { pack_id: string }[]).map(i => [i.pack_id, i]))
    return res.status(200).json({
      migrated,
      allowed: plan.features.allow_industry_templates,
      packs: PACK_LIST.map(p => ({ ...packSummary(p, lang), install: byId.get(p.id) || null })),
    })
  } catch (e) {
    console.error('[onboarding/templates] list error:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not load the templates' })
  }
}
