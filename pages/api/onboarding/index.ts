import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { PACK_IDS } from '@/lib/onboarding/packs/types'
import { WIZARD_STEPS, loadOverview, saveState, type OnboardingRow } from '@/lib/onboarding/state'

// GET   /api/onboarding → wizard state, derived checklist, sample counts, numbers
// PATCH /api/onboarding { industry?, step?: { id, status: done|skipped|null }, dismissed?, completed? }
// Read by the dashboard checklist (owner and team); writes: owner / team admin.
const patchSchema = z.object({
  industry: z.enum(PACK_IDS).nullable().optional(),
  step: z.object({ id: z.enum(WIZARD_STEPS), status: z.enum(['done', 'skipped']).nullable() }).optional(),
  dismissed: z.boolean().optional(),
  completed: z.boolean().optional(),
})

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'onboarding')
  if (!user) return
  try {
    if (req.method === 'PATCH') {
      const p = patchSchema.safeParse(req.body || {})
      if (!p.success) return res.status(400).json({ error: 'Invalid request', code: 'invalid' })
      const now = new Date().toISOString()
      const patch: Partial<OnboardingRow> = {}
      if (p.data.industry !== undefined) patch.industry = p.data.industry
      if (p.data.step) {
        const cur = await loadOverview(user.userId)
        const steps = { ...cur.state.steps }
        if (p.data.step.status) steps[p.data.step.id] = p.data.step.status
        else delete steps[p.data.step.id]
        patch.steps = steps
      }
      if (p.data.dismissed !== undefined) patch.dismissed_at = p.data.dismissed ? now : null
      if (p.data.completed !== undefined) patch.completed_at = p.data.completed ? now : null
      await saveState(supabaseAdmin(), user.userId, patch)
    }
    return res.status(200).json(await loadOverview(user.userId))
  } catch (e) {
    if (isMissingDbObject(e)) return res.status(503).json({ error: 'Onboarding is not set up yet', code: 'not_migrated' })
    console.error('[onboarding] error:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not load the setup progress' })
  }
}
