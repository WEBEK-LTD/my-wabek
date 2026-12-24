import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Growth } from '@/lib/growth/v1'
import { cancelCart, upsertCart } from '@/lib/growth/carts'
import { loadSettings } from '@/lib/growth/settings'

// POST /api/v1/growth/carts — an abandoned cart (checkout started with a phone, not ordered).
// Body: { cart_id*, phone*, name?, email?, total?, currency?, items?: [{ name, qty, price }], cart_url?, language?, abandoned_at?, source?: 'woocommerce'|'api', status?: 'cancelled' }
// status 'cancelled' (only cart_id and source needed) stops the reminders of that cart.
// Sends the reminder sequence of Cart recovery (1–3 timed messages) until
// POST /api/v1/growth/purchases reports an order for the phone or cart_id.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Growth(req, res, { feature: 'allow_cart_recovery', permission: 'contacts:write', methods: ['POST'] })
  if (!g) return
  const b = g.body
  const cartId = String(b.cart_id ?? b.id ?? '').trim()
  if (!cartId) return res.status(400).json({ error: 'cart_id required' })
  const source = b.source === 'woocommerce' ? 'woocommerce' : 'api'
  if (b.status === 'cancelled') {
    const c = await cancelCart(g.auth.userId, source, cartId)
    return c.ok ? res.status(200).json({ ok: true, id: c.id, status: 'closed', reminders: false }) : res.status(500).json({ error: 'failed' })
  }
  const settings = await loadSettings(g.auth.userId)
  const max = g.plan.limits.max_cart_reminders < 0 ? 3 : g.plan.limits.max_cart_reminders
  const r = await upsertCart(g.auth.userId, settings, {
    source, external_id: cartId,
    phone: typeof b.phone === 'string' || typeof b.phone === 'number' ? String(b.phone) : null,
    name: typeof b.name === 'string' ? b.name : null, email: typeof b.email === 'string' ? b.email : null,
    total: typeof b.total === 'number' || typeof b.total === 'string' ? b.total : null,
    currency: typeof b.currency === 'string' ? b.currency : null,
    items: Array.isArray(b.items) ? b.items as never : null,
    cart_url: typeof b.cart_url === 'string' ? b.cart_url : null,
    language: typeof b.language === 'string' ? b.language : null,
    abandoned_at: typeof b.abandoned_at === 'string' ? b.abandoned_at : null,
  }, max)
  if (!r.ok) return res.status(r.reason === 'external_id_required' ? 400 : 500).json({ error: r.reason })
  return res.status(200).json({ ok: true, id: r.id, status: r.reason === 'closed' ? 'closed' : 'open', reminders: settings.cart.enabled })
}
