import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail } from '@/lib/growth/api'
import { AUTO_KINDS, runCampaign, sanitizeConfig, type AutoKind } from '@/lib/growth/auto-campaigns'

// PUT  /api/growth/auto-campaigns/:kind — { enabled?, config? }
// POST /api/growth/auto-campaigns/:kind — run now (today's matches; each contact once per period)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PUT' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_auto_campaigns', write: true })
  if (!ctx) return
  const kind = String(req.query.kind || '') as AutoKind
  if (!AUTO_KINDS.includes(kind)) return res.status(400).json({ error: 'Unknown campaign' })
  const db = supabaseAdmin()
  try {
    const { data: existing } = await db.from('auto_campaigns').select('*').eq('user_id', ctx.ownerId).eq('kind', kind).maybeSingle()
    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      const config = sanitizeConfig(kind, b.config !== undefined ? b.config : existing?.config)
      const enabled = typeof b.enabled === 'boolean' ? b.enabled : !!existing?.enabled
      const { data, error } = await db.from('auto_campaigns').upsert({
        user_id: ctx.ownerId, kind, enabled, config, updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,kind' }).select('*').single()
      if (error) throw error
      return res.status(200).json({ campaign: { ...data, config } })
    }
    if (!existing) return res.status(400).json({ error: 'Save the campaign first', code: 'not_saved' })
    const { data: u } = await db.from('users').select('timezone').eq('id', ctx.ownerId).maybeSingle()
    const r = await runCampaign({ id: existing.id, user_id: ctx.ownerId, kind, config: existing.config }, { timeZone: (u?.timezone as string) || 'UTC', allowCoupon: ctx.plan?.features.allow_loyalty })
    return res.status(200).json(r)
  } catch (e) {
    return dbFail(res, e, 'save automatic campaign')
  }
}
