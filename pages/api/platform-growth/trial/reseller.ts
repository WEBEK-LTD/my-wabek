// GET/PUT /api/platform-growth/trial/reseller — a reseller's choice for the
// customers who sign up through their invite: 'inherit' (the platform trial)
// or 'off' ('on' is accepted and behaves like inherit: the admin switch stays
// the master). Owner only; needs a reseller profile.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods, dbFail, fail } from '@/lib/platform-growth/http'
import { RESELLER_TRIAL_MODES, type ResellerTrialMode } from '@/lib/platform-growth/trial/core'
import { getResellerTrialMode, loadTrialSettings, setResellerTrialMode } from '@/lib/platform-growth/trial/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'PUT'])) return
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const { data: rp, error } = await db.from('reseller_profiles').select('id').eq('user_id', user.userId).maybeSingle()
  if (error) return dbFail(res, 'reseller profile', error)
  if (!rp) return fail(res, 404, 'not_reseller', 'No reseller profile')

  try {
    if (req.method === 'PUT') {
      const mode = String((req.body || {}).mode || '')
      if (!(RESELLER_TRIAL_MODES as readonly string[]).includes(mode)) return fail(res, 400, 'invalid_mode', 'mode must be inherit, on or off')
      await setResellerTrialMode(db, user.userId, mode as ResellerTrialMode)
      await logAction({ userId: user.userId, action: 'reseller_trial_mode', details: { mode }, ipAddress: getClientIp(req) })
    }
    const [mode, settings] = await Promise.all([getResellerTrialMode(db, user.userId), loadTrialSettings(db)])
    return res.status(200).json({ mode: mode || 'inherit', platform: { enabled: settings.enabled, days: settings.days } })
  } catch (e) {
    return dbFail(res, 'reseller trial mode', e as { message?: string; code?: string })
  }
}
