// Wix eCommerce webhooks → CRM growth (called from pages/api/wix/webhook.ts).
//   abandoned_cart (Abandoned Checkout Created)  → stored cart + timed reminders
//   order_placed                                 → the customer's open carts close
//   order_paid                                   → recordPurchase (coupon, points, referral, review request)
// Returns handledCart = true when the growth sequence owns this cart, so the
// webhook does not also send its built-in single abandoned-cart message.
import { abandonedCheckoutFromPayload, ecomOrderFromPayload, ecomOrderId, cleanPhone, type WixEnvelope, type WixNotice } from '@/lib/wix-events'
import { fetchWixContact, type WixApiClient } from '@/lib/wix-api'
import { getGrowthPlan } from './plan'
import { loadSettings } from './settings'
import { closeCartsForOrder, upsertCart } from './carts'
import { recordPurchase } from './purchase'

type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const amountOf = (o: Obj | null): number => {
  const v = o?.priceSummary?.total?.amount ?? o?.totalPrice?.amount ?? o?.priceSummary?.subtotal?.amount ?? o?.subtotal?.amount
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const itemsOf = (o: Obj | null) => (Array.isArray(o?.lineItems) ? o!.lineItems : []).map((li: Obj) => ({
  name: li?.productName?.translated || li?.productName?.original || li?.itemName || li?.name || '',
  qty: Number(li?.quantity) || 1,
  price: Number(li?.price?.amount ?? li?.price) || 0,
}))

async function phoneFor(n: WixNotice, api: WixApiClient): Promise<string> {
  if (n.phone) return n.phone
  if (n.contactId && api.canCall()) {
    const c = await fetchWixContact(api, n.contactId).catch(() => null)
    if (c?.phone) return cleanPhone(c.phone)
  }
  return ''
}

export async function onWixNotice(p: { userId: string; notice: WixNotice; env: WixEnvelope; api: WixApiClient }): Promise<{ handledCart: boolean }> {
  const { notice: n } = p
  if (!['abandoned_cart', 'order_placed', 'order_paid'].includes(n.event)) return { handledCart: false }
  try {
    const plan = await getGrowthPlan(p.userId)
    if (n.event === 'abandoned_cart') {
      if (!plan.features.allow_cart_recovery) return { handledCart: false }
      const settings = await loadSettings(p.userId)
      if (!settings.cart.enabled || !settings.cart.sources.wix) return { handledCart: false }
      const checkout = abandonedCheckoutFromPayload(p.env)
      const phone = await phoneFor(n, p.api)
      const r = await upsertCart(p.userId, settings, {
        source: 'wix', external_id: n.dedupeId, phone, name: n.vars.customer_name || null,
        email: checkout?.buyerInfo?.email || null, currency: checkout?.currency || null,
        total: amountOf(checkout), items: itemsOf(checkout), cart_url: n.vars.checkout_url || checkout?.checkoutUrl || null,
      }, plan.limits.max_cart_reminders < 0 ? 3 : plan.limits.max_cart_reminders)
      return { handledCart: r.ok }
    }
    const order = ecomOrderFromPayload(p.env)
    const orderId = ecomOrderId(p.env) || n.dedupeId
    const phone = await phoneFor(n, p.api)
    const amount = amountOf(order) || Number(String(n.vars.total || '').replace(/[^0-9.]/g, '')) || 0
    if (n.event === 'order_placed') {
      if (plan.features.allow_cart_recovery) await closeCartsForOrder({ userId: p.userId, phone, source: 'wix', externalId: order?.checkoutId || null, orderRef: `wix:${orderId}`, amount })
      return { handledCart: false }
    }
    // order_paid
    const coupon = (Array.isArray(order?.appliedDiscounts) ? order!.appliedDiscounts : []).map((d: Obj) => d?.coupon?.code).find(Boolean) || null
    await recordPurchase({
      userId: p.userId, phone, name: n.vars.customer_name || null, amount, currency: order?.currency || null,
      orderRef: `wix:${orderId}`, source: 'wix', couponCode: coupon, cartExternalId: order?.checkoutId || null,
    })
  } catch (e) {
    console.error('[growth/wix] bridge failed:', (e as Error)?.message)
  }
  return { handledCart: false }
}
