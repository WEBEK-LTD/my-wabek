import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { logAction } from '@/lib/middleware'
import { dayKeyInTz } from '@/lib/tz-dates'
import { nhAccess } from '@/lib/number-health/server/access'
import { ownerTz } from '@/lib/number-health/server/costs'
import { planDay, validateWarmup, warmupStatus, WARMUP_DEFAULTS, type WarmupPlan } from '@/lib/number-health/warmup'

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
  if (!inst || !(await memberMayUseInstance(db, user, instanceId))) return res.status(404).json({ error: 'Number not found', code: 'not_found' })
  const actor = user.actualUserId || user.userId
  const today = dayKeyInTz(new Date(), await ownerTz(db, user.userId))
  const { data: old, error: oldErr } = await db.from('number_warmup_plans').select('status, start_date, days').eq('instance_id', instanceId).eq('user_id', user.userId).maybeSingle()
  if (oldErr) return res.status(500).json({ error: 'Failed to load the plan', code: 'save_failed' })
  const status = old ? warmupStatus(old as WarmupPlan, today) : null

  /** Answers 403 when the plan allows no further number to warm up. Finished plans do not count. */
  const overLimit = async (): Promise<boolean> => {
    const max = access.limits.warmup_numbers
    if (max < 0) return false
    const { data, error } = await db.from('number_warmup_plans').select('status, start_date, days').eq('user_id', user.userId).eq('status', 'active').neq('instance_id', instanceId)
    if (error) { res.status(500).json({ error: 'Failed to check the plan limit', code: 'save_failed' }); return true }
    if ((data as WarmupPlan[]).filter(p => warmupStatus(p, today) === 'active').length < max) return false
    res.status(403).json({ error: `Your plan allows warm-up on ${max} number(s)`, code: 'plan_limit', limit: max, upgrade_required: true })
    return true
  }

  if (req.method === 'POST') {
    const b = req.body || {}
    const given = typeof b.start_date === 'string' ? b.start_date : ''
    const plan = {
      days: Number(b.days ?? WARMUP_DEFAULTS.days),
      start_cap: Number(b.start_cap ?? WARMUP_DEFAULTS.start_cap),
      target_cap: Number(b.target_cap ?? WARMUP_DEFAULTS.target_cap),
      curve: b.curve === 'linear' ? 'linear' as const : 'exponential' as const,
      // Not given: a running plan keeps its date, a new or finished one starts today.
      start_date: given || (old && status !== 'completed' ? String(old.start_date) : today),
    }
    // Editing a paused or skipped plan does not start it: only Resume does.
    const next = status === 'paused' || status === 'skipped' ? status : 'active'
    const bad = validateWarmup(plan) || (given && next === 'active' && planDay(given, today) > plan.days ? 'start_date' : null)
    if (bad) return res.status(400).json({ error: `Invalid ${bad}`, code: 'invalid', field: bad })
    if (next === 'active' && await overLimit()) return
    const { data, error } = await db.from('number_warmup_plans').upsert({
      user_id: user.userId, instance_id: instanceId, ...plan, status: next, ...(next === 'skipped' ? {} : { skipped_at: null, skipped_by: null }), updated_at: new Date().toISOString(),
    }, { onConflict: 'instance_id' }).select().maybeSingle()
    if (error) return res.status(500).json({ error: 'Failed to save the plan', code: 'save_failed' })
    return res.status(200).json({ plan: data })
  }

  if (req.method === 'PATCH') {
    const action = String(req.body?.action || '')
    if (!['skip', 'pause', 'resume'].includes(action)) return res.status(400).json({ error: 'Unknown action', code: 'invalid' })
    if (action === 'skip' && req.body?.confirm !== true) return res.status(400).json({ error: 'Skipping a warm-up needs confirm: true', code: 'confirm_required' })
    if (!old) return res.status(404).json({ error: 'No warm-up plan for this number', code: 'not_found' })
    if (status === 'completed') return res.status(409).json({ error: 'This warm-up is finished', code: 'finished' })
    if (action === 'resume' && await overLimit()) return
    const { data, error } = await db.from('number_warmup_plans').update({
      status: action === 'skip' ? 'skipped' : action === 'pause' ? 'paused' : 'active', updated_at: new Date().toISOString(),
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
