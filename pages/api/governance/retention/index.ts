import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { bodyOf, govFail, requireGov } from '@/lib/governance/server'
import { RETENTION_TARGETS, isRetentionTarget, previewRetention, validDays } from '@/lib/governance/retention'
import { audit } from '@/lib/governance/audit'

/**
 * GET  /api/governance/retention → { policies: [{ target, days, enabled, confirmed_at, last_run_at, last_deleted }] }
 * POST /api/governance/retention { target, days, action: 'preview' } → { count, cutoff, oldest }
 * POST /api/governance/retention { target, days, action: 'enable', confirm: 'DELETE' } → turns the policy on
 * POST /api/governance/retention { target, action: 'disable' }
 * Owner / team admin; plan allow_retention_policies (Business). Never on by default.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_retention_policies', adminOnly: true, methods: ['GET', 'POST'] })
  if (!c) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const { data, error } = await db.from('retention_policies').select('target, days, enabled, confirmed_at, last_run_at, last_deleted').eq('user_id', c.ownerId)
      if (error) return govFail(res, 'retention.list', error)
      const byTarget = new Map((data || []).map(p => [p.target as string, p]))
      return res.status(200).json({ policies: RETENTION_TARGETS.map(t => byTarget.get(t) || { target: t, days: null, enabled: false, confirmed_at: null, last_run_at: null, last_deleted: 0 }) })
    }
    const b = bodyOf(req)
    if (!isRetentionTarget(b.target)) return res.status(400).json({ error: 'Invalid target', code: 'invalid_target' })
    if (b.action === 'disable') {
      const { error } = await db.from('retention_policies').update({ enabled: false, updated_at: new Date().toISOString() }).eq('user_id', c.ownerId).eq('target', b.target)
      if (error) return govFail(res, 'retention.disable', error)
      await audit(req, c.user, { action: 'disable', entity_type: 'retention', entity_id: b.target })
      return res.status(200).json({ ok: true })
    }
    const days = validDays(b.days)
    if (!days) return res.status(400).json({ error: 'Choose between 7 and 3650 days', code: 'invalid_days' })
    if (b.action === 'preview') return res.status(200).json(await previewRetention(c.ownerId, b.target, days))
    if (b.action === 'enable') {
      if (b.confirm !== 'DELETE') return res.status(400).json({ error: 'Type DELETE to confirm', code: 'confirm_mismatch' })
      const now = new Date().toISOString()
      const { error } = await db.from('retention_policies').upsert({
        user_id: c.ownerId, target: b.target, days, enabled: true, confirmed_at: now, confirmed_by: c.actorId, updated_at: now,
      }, { onConflict: 'user_id,target' })
      if (error) return govFail(res, 'retention.enable', error)
      await audit(req, c.user, { action: 'enable', entity_type: 'retention', entity_id: b.target, summary: `${b.target} older than ${days} days`, after: { days } })
      return res.status(200).json({ ok: true })
    }
    return res.status(400).json({ error: 'Invalid action', code: 'invalid_action' })
  } catch (e) {
    return govFail(res, 'retention', e)
  }
}
