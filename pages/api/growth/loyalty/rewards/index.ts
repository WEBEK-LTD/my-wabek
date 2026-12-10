import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail } from '@/lib/growth/api'
import { rewardFields } from '@/lib/growth/validate'

// GET / POST /api/growth/loyalty/rewards — rewards customers redeem with points.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_loyalty' })
  if (!ctx) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const { data, error } = await db.from('loyalty_rewards').select('*').eq('user_id', ctx.ownerId).order('points_cost')
      if (error) throw error
      return res.status(200).json({ rewards: data || [] })
    }
    const f = rewardFields(req.body || {})
    if ('error' in f) return res.status(400).json(f)
    const { count } = await db.from('loyalty_rewards').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId)
    if ((count || 0) >= 20) return res.status(400).json({ error: 'Up to 20 rewards', code: 'too_many' })
    const { data, error } = await db.from('loyalty_rewards').insert({ user_id: ctx.ownerId, ...f }).select('*').single()
    if (error) throw error
    return res.status(201).json({ reward: data })
  } catch (e) {
    return dbFail(res, e, 'save reward')
  }
}
