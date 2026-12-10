import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, idParam } from '@/lib/growth/api'
import { rewardFields } from '@/lib/growth/validate'

// PUT / DELETE /api/growth/loyalty/rewards/:id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PUT' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_loyalty' })
  if (!ctx) return
  const id = idParam(req)
  if (!id) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  try {
    if (req.method === 'DELETE') {
      const { error } = await db.from('loyalty_rewards').delete().eq('id', id).eq('user_id', ctx.ownerId)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }
    const body = req.body || {}
    const f = Object.keys(body).length === 1 && typeof body.is_active === 'boolean' ? { is_active: body.is_active } : rewardFields(body)
    if ('error' in f) return res.status(400).json(f)
    const { data, error } = await db.from('loyalty_rewards').update(f).eq('id', id).eq('user_id', ctx.ownerId).select('*').maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Reward not found' })
    return res.status(200).json({ reward: data })
  } catch (e) {
    return dbFail(res, e, 'update reward')
  }
}
