// POST /api/commerce/fx — fetch today's exchange rates for the base currency
// (open.er-api.com) and save them; rates can also be typed in settings.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce, isManager } from '@/lib/commerce/access'
import { getCommerceSettings, publicSettings } from '@/lib/commerce/settings'
import { fetchExchangeRates } from '@/lib/commerce/sync'
import { allow, sendError } from '@/lib/commerce/api'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  if (!isManager(c.user)) return res.status(403).json({ error: 'Only the account owner or a team admin can change exchange rates', code: 'member_forbidden' })
  const db = supabaseAdmin()
  try {
    const s = await getCommerceSettings(c.ownerId, db)
    let rates: Record<string, number>
    try { rates = await fetchExchangeRates(s.base_currency) } catch { return res.status(502).json({ error: 'Exchange rates are unavailable right now. Enter them by hand or try later.', code: 'fx_unavailable' }) }
    const { error } = await db.from('commerce_settings').upsert({ user_id: c.ownerId, fx_rates: rates, fx_updated_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    if (error) throw error
    return res.status(200).json({ settings: publicSettings(await getCommerceSettings(c.ownerId, db)) })
  } catch (e) { return sendError(res, e, 'fx') }
}
