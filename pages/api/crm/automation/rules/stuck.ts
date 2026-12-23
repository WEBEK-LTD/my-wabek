import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, qstr } from '@/lib/crm-automation/server'
import { sanitizeTriggerConfig } from '@/lib/crm-automation/logic'

// GET /api/crm/automation/rules/stuck?days=&pipeline_id=&stage_id= — how many open deals have not
// moved for that long: the editor asks whether a new "deal does not move" rule includes them.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAutomation(req, res, { feature: 'allow_deal_automation' })
  if (!ctx) return
  try {
    const cfg = sanitizeTriggerConfig('deal_idle', { days: qstr(req.query.days), pipeline_id: qstr(req.query.pipeline_id), stage_id: qstr(req.query.stage_id) })
    let q = ctx.db.from('crm_deals').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId).eq('status', 'open')
      .lte('stage_changed_at', new Date(Date.now() - cfg.days! * 86400_000).toISOString())
    if (cfg.pipeline_id) q = q.eq('pipeline_id', cfg.pipeline_id)
    if (cfg.stage_id) q = q.eq('stage_id', cfg.stage_id)
    const { count, error } = await q
    if (error) throw error
    return res.status(200).json({ count: count || 0 })
  } catch (e) {
    return autoDbError(res, e, 'stuck deals')
  }
}
