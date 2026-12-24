// POST /api/commerce/orders/preview — the totals POST /api/commerce/orders would give for the same body; creates nothing.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCommerce, isManager } from '@/lib/commerce/access'
import { previewOrder } from '@/lib/commerce/orders'
import { allow, body, isUuid, sendError } from '@/lib/commerce/api'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res, { write: false })
  if (!c) return
  const b = body(req)
  try {
    return res.status(200).json(await previewOrder({
      userId: c.ownerId, contactId: isUuid(b.contact_id) ? b.contact_id : null, customerPhone: String(b.customer_phone || ''),
      items: Array.isArray(b.items) ? b.items : [], currency: b.currency, discountPct: b.discount_pct,
      address: b.address && typeof b.address === 'object' ? b.address : null, deliveryFee: b.delivery_fee === '' || b.delivery_fee === undefined ? null : b.delivery_fee,
      source: 'manual', priceListId: isUuid(b.price_list_id) ? b.price_list_id : null, priceListsAllowed: c.access.priceLists, canApprove: isManager(c.user),
    }))
  } catch (e) { return sendError(res, e, 'order preview') }
}
