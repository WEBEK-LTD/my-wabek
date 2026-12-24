// POST /api/commerce/zones/quote { lat, lng } | { city } | { text }, subtotal, currency → zone + fee
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { quoteDelivery, cleanAddress } from '@/lib/commerce/orders'
import { isCurrency } from '@/lib/commerce/constants'
import { allow, body, sendError } from '@/lib/commerce/api'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res, { write: false })
  if (!c) return
  const db = supabaseAdmin()
  try {
    const b = body(req)
    const s = await getCommerceSettings(c.ownerId, db)
    const address = cleanAddress(b)
    if (!address) return res.status(400).json({ error: 'Enter a location, a city or an address', code: 'invalid_address' })
    const currency = isCurrency(b.currency) ? b.currency : s.base_currency
    const r = await quoteDelivery(db, c.ownerId, address, Number(b.subtotal) || 0, currency, s)
    return res.status(200).json({ zone: r.zone ? { id: r.zone.id, name: r.zone.name } : null, fee: r.rateMissing ? null : r.fee, rate_missing: r.rateMissing, currency, free_delivery: r.freeDelivery, below_minimum: r.belowMinimum, has_zones: r.hasZones })
  } catch (e) { return sendError(res, e, 'quote') }
}
