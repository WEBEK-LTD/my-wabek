// Wix orders and the COD confirmation bot. Called from /api/wix/webhook.
import type { WixApiClient } from '@/lib/wix-api'
import { fetchWixContact, fetchWixMemberContact } from '@/lib/wix-api'
import { cleanPhone, ecomOrderFromPayload, ecomOrderId, isInternationalPhone, type WixEnvelope, type WixNotice } from '@/lib/wix-events'
import { supabaseAdmin } from '@/lib/supabase'
import { applyStoreNewsFor, createOrder } from './cod'
import { loadSettings, qwPlan } from './server'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Obj = Record<string, any>

const UNPAID = new Set(['NOT_PAID', 'PENDING', 'UNPAID', 'PARTIALLY_PAID'])

/** Cancelled, paid or shipped in Wix: the bot stops asking the customer. */
export async function updateWixCodOrder(userId: string, env: WixEnvelope, event: string): Promise<void> {
  try {
    await applyStoreNewsFor(userId, 'wix', ecomOrderId(env), { cancelled: event === 'order_cancelled', paid: event === 'order_paid', shipped: event === 'order_shipped' })
  } catch (e) {
    console.error('[crm-qw] wix COD update failed:', (e as Error)?.message)
  }
}

/**
 * "Order placed" → confirmation. Returns true when the bot took the order (the
 * plain "order received" notification is then not sent: the confirmation replaces it).
 */
export async function startWixCodOrder(userId: string, env: WixEnvelope, api: WixApiClient, n: WixNotice): Promise<boolean> {
  try {
    const db = supabaseAdmin()
    const s = (await loadSettings(db, userId)).cod
    if (!s.enabled || !s.sources.wix || !s.wix_unpaid_as_cod) return false
    if (!(await qwPlan(userId)).features.allow_cod_confirm) return false
    const orderId = ecomOrderId(env)
    let order: Obj | null = ecomOrderFromPayload(env)
    if (!order && orderId && api.canCall()) {
      const r = await api.get(`/ecom/v1/orders/${encodeURIComponent(orderId)}`)
      if (r.ok) order = (r.data?.order || r.data) as Obj
    }
    if (!order || !UNPAID.has(String(order.paymentStatus || '').toUpperCase())) return false

    let phone = n.phone
    let name = n.vars.customer_name || ''
    if ((!phone || !isInternationalPhone(n.rawPhone)) && (n.contactId || n.memberId)) {
      const c = n.contactId ? await fetchWixContact(api, n.contactId) : await fetchWixMemberContact(api, n.memberId)
      if (c?.phone) phone = cleanPhone(c.phone)
      if (!name && c?.firstName) name = c.firstName
    }
    if (!phone) return false
    const items = Array.isArray(order.lineItems) ? order.lineItems.slice(0, 50).map((li: Obj) => ({
      name: String(li?.productName?.translated || li?.productName?.original || li?.catalogReference?.catalogItemId || '').slice(0, 200),
      quantity: Number(li?.quantity) || 1,
      price: Number(li?.price?.amount) || undefined,
    })).filter((i: { name: string }) => i.name) : []
    const addr = order.shippingInfo?.logistics?.shippingDestination?.address || order.billingInfo?.address || null
    const r = await createOrder(userId, {
      source: 'wix',
      external_id: String(order.id || orderId),
      order_number: String(order.number || order.id || orderId),
      customer_name: name || null,
      phone,
      currency: order.currency || null,
      total: Number(order.priceSummary?.total?.amount ?? order.totals?.total ?? 0) || 0,
      items,
      shipping_address: addr ? [addr.addressLine1 || addr.addressLine, addr.city, addr.subdivision, addr.country].filter(Boolean).join(', ').slice(0, 1000) : null,
      payment_method: 'cod',
    }, { type: 'store' })
    return r.ok && !['not_required'].includes(String(r.order.status))
  } catch (e) {
    console.error('[crm-qw] wix COD hook failed:', (e as Error)?.message)
    return false
  }
}
