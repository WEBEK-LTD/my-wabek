import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, idParam } from '@/lib/growth/api'

// POST /api/growth/carts/:id — { action: 'stop' } stop the reminders of one cart.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_cart_recovery', write: true })
  if (!ctx) return
  const id = idParam(req)
  if (!id) return res.status(400).json({ error: 'Invalid id' })
  try {
    const { data, error } = await supabaseAdmin().from('abandoned_carts').update({ status: 'expired', next_reminder_at: null, updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', ctx.ownerId).eq('status', 'open').select('id').maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Cart not found or already closed' })
    return res.status(200).json({ ok: true })
  } catch (e) {
    return dbFail(res, e, 'stop cart reminders')
  }
}
