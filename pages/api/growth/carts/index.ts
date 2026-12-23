import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, pageRange, str } from '@/lib/growth/api'
import { cartReport, type CartTotals } from '@/lib/growth/core/cart-report'

const LIST_COLS = 'id, source, phone, name, currency, total, items, cart_url, status, reminders_sent, last_reminder_at, next_reminder_at, abandoned_at, recovered_amount, recovered_at, last_error'

// GET /api/growth/carts?days=30&status=&page=&limit= — report of the period + a page of its carts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_cart_recovery' })
  if (!ctx) return
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30))
  const since = new Date(Date.now() - days * 86_400_000).toISOString()
  const db = supabaseAdmin()
  try {
    const status = str(req.query.status, 20)
    const matching = (cols: string, opts?: { count: 'exact'; head: true }) => {
      const q = db.from('abandoned_carts').select(cols, opts).eq('user_id', ctx.ownerId).gte('abandoned_at', since)
      return status ? q.eq('status', status) : q
    }
    const [totals, list, count] = await Promise.all([
      db.rpc('cart_recovery_totals', { p_user: ctx.ownerId, p_since: since }),
      matching(LIST_COLS).order('abandoned_at', { ascending: false }).order('id').range(...pageRange(req)),
      matching('id', { count: 'exact', head: true }),
    ])
    const error = totals.error || list.error || count.error
    if (error) throw error
    return res.status(200).json({ ...cartReport(totals.data as CartTotals), carts: list.data || [], total: count.count || 0 })
  } catch (e) {
    return dbFail(res, e, 'load carts')
  }
}
