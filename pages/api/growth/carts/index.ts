import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, str } from '@/lib/growth/api'

// GET /api/growth/carts?days=30&status= — recovered-revenue report + carts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_cart_recovery' })
  if (!ctx) return
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30))
  const since = new Date(Date.now() - days * 86_400_000).toISOString()
  const db = supabaseAdmin()
  try {
    const { data, error } = await db.from('abandoned_carts').select('id, source, phone, name, currency, total, items, cart_url, status, reminders_sent, last_reminder_at, next_reminder_at, abandoned_at, recovered_amount, recovered_at, last_error')
      .eq('user_id', ctx.ownerId).gte('abandoned_at', since).order('abandoned_at', { ascending: false }).limit(1000)
    if (error) throw error
    const rows = data || []
    const recovered = rows.filter(r => r.status === 'recovered')
    const reminded = rows.filter(r => (r.reminders_sent || 0) > 0)
    // Daily recovered revenue for the chart.
    const daily: Record<string, number> = {}
    for (const r of recovered) { const d = String(r.recovered_at || r.abandoned_at).slice(0, 10); daily[d] = (daily[d] || 0) + Number(r.recovered_amount || 0) }
    const status = str(req.query.status, 20)
    return res.status(200).json({
      stats: {
        abandoned: rows.length,
        abandoned_value: rows.reduce((s, r) => s + Number(r.total || 0), 0),
        reminded: reminded.length,
        reminders_sent: rows.reduce((s, r) => s + (r.reminders_sent || 0), 0),
        recovered: recovered.length,
        recovered_revenue: recovered.reduce((s, r) => s + Number(r.recovered_amount || 0), 0),
        recovery_rate: reminded.length ? Math.round((recovered.length / reminded.length) * 1000) / 10 : 0,
        open: rows.filter(r => r.status === 'open').length,
        currency: rows.find(r => r.currency)?.currency || null,
        by_source: ['woocommerce', 'wix', 'api'].map(s => ({ source: s, carts: rows.filter(r => r.source === s).length, recovered: recovered.filter(r => r.source === s).length, revenue: recovered.filter(r => r.source === s).reduce((a, r) => a + Number(r.recovered_amount || 0), 0) })),
      },
      daily: Object.entries(daily).sort(([a], [b]) => a.localeCompare(b)).map(([date, revenue]) => ({ date, revenue })),
      carts: (status ? rows.filter(r => r.status === status) : rows).slice(0, 300),
    })
  } catch (e) {
    return dbFail(res, e, 'load carts')
  }
}
