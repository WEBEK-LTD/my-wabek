import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { logAction } from '@/lib/middleware'
import { forgetRates } from '@/lib/number-health/server/costs'
import { ALL_MARKETS } from '@/lib/number-health/countries'
import { PRICING_CATEGORIES } from '@/lib/number-health/pricing'

const rowSchema = z.object({
  market: z.string().refine(m => ALL_MARKETS.includes(m)),
  category: z.enum(PRICING_CATEGORIES as [string, ...string[]]),
  price: z.number().min(0).max(10),
  verify: z.boolean().optional(),
  notes: z.string().max(500).nullable().optional(),
})

// Platform admin: Meta per-message rate card (USD).
//   GET  → all rows
//   PUT  { rows: [{ market, category, price, verify?, notes? }] } → upsert (max 300)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  if (req.method === 'GET') {
    const { data, error } = await db.from('messaging_rates').select('*').order('market').order('category')
    if (error) {
      if (isMissingDbObject(error)) return res.status(200).json({ rates: [], not_migrated: true })
      return res.status(500).json({ error: 'Failed to load rates' })
    }
    return res.status(200).json({ rates: data || [] })
  }
  if (req.method === 'PUT') {
    const parsed = z.object({ rows: z.array(rowSchema).min(1).max(300) }).safeParse(req.body || {})
    if (!parsed.success) return res.status(400).json({ error: 'Invalid rates', details: parsed.error.errors })
    const now = new Date().toISOString()
    const withNotes = parsed.data.rows.some(r => r.notes !== undefined) // left out = the stored notes stay
    const { error } = await db.from('messaging_rates').upsert(parsed.data.rows.map(r => ({
      market: r.market, category: r.category, price: r.price, currency: 'USD',
      verify: r.verify ?? false, updated_at: now, updated_by: admin.userId,
      ...(withNotes ? { notes: r.notes ?? null } : {}),
    })), { onConflict: 'market,category' })
    if (error) return res.status(500).json({ error: 'Failed to save rates' })
    forgetRates()
    await logAction({ userId: admin.userId, action: 'messaging_rates_updated', resource: 'messaging_rates', details: { rows: parsed.data.rows.length } })
    return res.status(200).json({ ok: true })
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
