import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { dayKeyInTz } from '@/lib/tz-dates'
import { nhAccess } from '@/lib/number-health/server/access'
import { ownerTz } from '@/lib/number-health/server/costs'
import { validateWarmup, WARMUP_DEFAULTS } from '@/lib/number-health/warmup'

// Warm-up plan per number.
//   POST   { instance_id, days, start_cap, target_cap, curve, start_date? }  create / replace
//   PATCH  { instance_id, action: 'skip' | 'pause' | 'resume', confirm? }    skip needs confirm: true
//   DELETE ?instance_id=
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'send_quality')
  if (!user) return
  let access
  try { access = await nhAccess(user.userId) } catch { return res.status(500).json({ error: 'Failed to load plan' }) }
  if (!access.features.allow_warmup) return res.status(403).json({ error: 'Upgrade required', code: 'plan_feature', feature: 'allow_warmup', upgrade_required: true })
  const db = supabaseAdmin()
  const instanceId = String(req.body?.instance_id || req.query.instance_id || '')
  if (!/^[0-9a-f-]{36}$/i.test(instanceId)) return res.status(400).json({ error: 'instance_id required', code: 'invalid_instance' })
  const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', instanceId).eq('user_id', user.userId).maybeSingle()
  if (!inst) return res.status(404).json({ error: 'Number not found', code: 'not_found' })
  const actor = user.actualUserId || user.userId

  if (req.method === 'POST') {
    const tz = await ownerTz(db, user.userId)
    const b = req.body || {}
    const plan = {
      days: Number(b.days ?? WARMUP_DEFAULTS.days),
      start_cap: Number(b.start_cap ?? WARMUP_DEFAULTS.start_cap),
      target_cap: Number(b.target_cap ?? WARMUP_DEFAULTS.target_cap),
      curve: b.curve === 'linear' ? 'linear' as const : 'exponential' as const,
      start_date: typeof b.start_date === 'string' && b.start_date ? b.start_date : dayKeyInTz(new Date(), tz),
    }
    const bad = validateWarmup(plan)
    if (bad) return res.status(400).json({ error: `Invalid ${bad}`, code: 'invalid', field: bad })
    // Plan limit: numbers with an active plan (this one excluded).
    const max = access.limits.warmup_numbers
    if (max >= 0) {
      const { count } = await db.from('number_warmup_plans').select('id', { count: 'exact', head: true }).eq('user_id', user.userId).eq('status', 'active').neq('instance_id', instanceId)
      if ((count || 0) >= max) return res.status(403).json({ error: `Your plan allows warm-up on ${max} number(s)`, code: 'plan_limit', limit: max, upgrade_required: true })
    }
    const { data, error } = await db.from('number_warmup_plans').upsert({
      user_id: user.userId, instance_id: instanceId, ...plan, status: 'active', skipped_at: null, skipped_by: null, updated_at: new Date().toISOString(),
    }, { onConflict: 'instance_id' }).select().maybeSingle()
    if (error) return res.status(500).json({ error: 'Failed to save the plan', code: 'save_failed' })
    return res.status(200).json({ plan: data })
  }

  if (req.method === 'PATCH') {
    const action = String(req.body?.action || '')
    if (!['skip', 'pause', 'resume'].includes(action)) return res.status(400).json({ error: 'Unknown action', code: 'invalid' })
    if (action === 'skip' && req.body?.confirm !== true) return res.status(400).json({ error: 'Skipping a warm-up needs confirm: true', code: 'confirm_required' })
    const status = action === 'skip' ? 'skipped' : action === 'pause' ? 'paused' : 'active'
    const { data, error } = await db.from('number_warmup_plans').update({
      status, updated_at: new Date().toISOString(),
      ...(action === 'skip' ? { skipped_at: new Date().toISOString(), skipped_by: actor } : {}),
    }).eq('instance_id', instanceId).eq('user_id', user.userId).select().maybeSingle()
    if (error) return res.status(500).json({ error: 'Failed to update the plan', code: 'save_failed' })
    if (!data) return res.status(404).json({ error: 'No warm-up plan for this number', code: 'not_found' })
    if (action === 'skip') await logAction({ userId: user.userId, action: 'warmup_skipped', resource: 'whatsapp_instances', resourceId: instanceId, details: { by: actor } })
    return res.status(200).json({ plan: data })
  }

  if (req.method === 'DELETE') {
    const { error } = await db.from('number_warmup_plans').delete().eq('instance_id', instanceId).eq('user_id', user.userId)
    if (error) return res.status(500).json({ error: 'Failed to delete the plan', code: 'save_failed' })
    return res.status(200).json({ ok: true })
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
