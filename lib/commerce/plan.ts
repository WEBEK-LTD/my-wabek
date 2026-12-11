// Plan row → commerce access (pure; see lib/commerce/access.ts).

export interface CommerceAccess {
  commerce: boolean
  priceLists: boolean
  maxProducts: number
  maxOrdersMonth: number
}

export const NO_ACCESS: CommerceAccess = { commerce: false, priceLists: false, maxProducts: 0, maxOrdersMonth: 0 }

const limitOf = (v: unknown, enabled: boolean): number => {
  const n = parseInt(String(v ?? ''), 10)
  if (!enabled) return 0
  if (!Number.isFinite(n) || n <= 0) return -1
  return n
}

/** Pure: plan row → access (exported for tests). */
export function accessFromPlan(plan: Record<string, unknown> | null): CommerceAccess {
  if (!plan) return NO_ACCESS
  const commerce = plan.allow_commerce === true
  return {
    commerce,
    priceLists: commerce && plan.allow_price_lists === true,
    maxProducts: limitOf(plan.max_products, commerce),
    maxOrdersMonth: limitOf(plan.max_orders_month, commerce),
  }
}
