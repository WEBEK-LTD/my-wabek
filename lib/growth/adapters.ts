// Adapters to the deals (lib/crm/deals.ts) and orders (lib/commerce) modules,
// which live on other branches. This module never imports them: they register
// their functions here, so the growth code builds and runs on its own. Until
// an adapter is registered, the call answers { ok: false, reason: 'unavailable' }
// and the quote is simply marked accepted. Ids are plain nullable columns
// (quotes.deal_id / quotes.order_id, no foreign keys).
//
// Wiring once crm/deals and crm/commerce are merged — create
// lib/growth/adapters-wiring.ts and import it at the top of lib/growth/quotes.ts:
//
//   import { registerGrowthAdapters } from './adapters'
//   import { updateDeal } from '@/lib/crm/deals'
//   import { createOrder } from '@/lib/commerce'
//   registerGrowthAdapters({
//     markDealWon: p => updateDeal(p.userId, null, p.dealId, { status: 'won', value: p.amount }).then(d => ({ id: d.id })),
//     createOrderFromQuote: p => createOrder({
//       userId: p.userId, contactId: p.contactId, customerName: p.customer.name, customerPhone: p.customer.phone,
//       currency: p.currency, items: p.items.map(i => ({ name: i.name, unit_price: i.unit_price, quantity: i.qty })),
//       source: 'quote', externalSource: 'quote', externalId: p.quoteId, notes: `Quote ${p.number}`,
//     }).then(r => ({ id: r.order.id })),
//   })

export type AdapterResult = { ok: true; id?: string } | { ok: false; reason: 'unavailable' | 'failed'; error?: string }

export interface DealWonInput { userId: string; dealId: string; amount: number; currency: string; quoteId: string }
export interface OrderFromQuoteInput {
  userId: string; quoteId: string; number: string; contactId: string | null; customer: { name: string; phone: string; email: string }
  currency: string; items: Array<{ name: string; qty: number; unit_price: number }>; total: number
}

export interface GrowthAdapters {
  markDealWon?: (p: DealWonInput) => Promise<{ id?: string } | unknown>
  createOrderFromQuote?: (p: OrderFromQuoteInput) => Promise<{ id?: string } | unknown>
}

const registry: GrowthAdapters = {}

export function registerGrowthAdapters(a: GrowthAdapters): void { Object.assign(registry, a) }

export function adapterAvailable(name: keyof GrowthAdapters): boolean { return typeof registry[name] === 'function' }

const idOf = (r: unknown): string | undefined => {
  const o = r as { id?: unknown; order?: { id?: unknown } } | null
  const id = o?.id ?? o?.order?.id
  return typeof id === 'string' && id ? id : undefined
}

/** Mark a deal won (quote accepted with accept_action = win_deal). */
export async function markDealWon(p: DealWonInput): Promise<AdapterResult> {
  const f = registry.markDealWon
  if (!f) return { ok: false, reason: 'unavailable' }
  try { return { ok: true, id: idOf(await f(p)) || p.dealId } } catch (e) { return { ok: false, reason: 'failed', error: (e as Error)?.message } }
}

/** Create an order from an accepted quote (accept_action = create_order). */
export async function createOrderFromQuote(p: OrderFromQuoteInput): Promise<AdapterResult> {
  const f = registry.createOrderFromQuote
  if (!f) return { ok: false, reason: 'unavailable' }
  try { return { ok: true, id: idOf(await f(p)) } } catch (e) { return { ok: false, reason: 'failed', error: (e as Error)?.message } }
}
