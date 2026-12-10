// Adapters to the deals (lib/crm/deals.ts) and orders (lib/commerce) modules,
// built by other engineers. They are loaded dynamically and every call is
// optional: when a module (or the function) is not there yet, the adapter
// answers { ok: false, reason: 'unavailable' } and the quote keeps working.
// Ids are stored as plain nullable columns (no foreign keys).

export type AdapterResult = { ok: true; id?: string } | { ok: false; reason: 'unavailable' | 'failed'; error?: string }

type AnyFn = (...args: unknown[]) => Promise<unknown>

/**
 * Adapter functions can also be registered explicitly by the other modules
 * (e.g. `registerGrowthAdapters({ markDealWon })` in lib/crm/deals.ts), which
 * takes precedence over the automatic lookup below.
 */
export interface GrowthAdapters { markDealWon?: AnyFn; createOrderFromQuote?: AnyFn }
const registry: GrowthAdapters = {}
export function registerGrowthAdapters(a: GrowthAdapters): void { Object.assign(registry, a) }

// Automatic lookup: lib/crm/deals.ts and lib/commerce/index.ts, when present.
// A webpack context (not a literal import) keeps the build working while those
// modules do not exist yet: the context is then simply empty.
async function load(mod: 'deals' | 'commerce'): Promise<Record<string, unknown> | null> {
  try {
    if (mod === 'deals') return await import(`@/lib/crm/${'deals'}`).catch(() => null)
    return await import(`@/lib/commerce/${'index'}`).catch(() => null)
  } catch {
    return null
  }
}

function fn(m: Record<string, unknown> | null, ...names: string[]): AnyFn | null {
  for (const n of names) if (m && typeof m[n] === 'function') return m[n] as AnyFn
  return null
}

/** Mark a deal won (quote accepted with accept_action = win_deal). */
export async function markDealWon(p: { userId: string; dealId: string; amount: number; currency: string; quoteId: string }): Promise<AdapterResult> {
  const f = registry.markDealWon || fn(await load('deals'), 'markDealWon', 'winDeal')
  if (!f) return { ok: false, reason: 'unavailable' }
  try {
    await f({ userId: p.userId, dealId: p.dealId, amount: p.amount, currency: p.currency, source: 'quote', sourceId: p.quoteId })
    return { ok: true, id: p.dealId }
  } catch (e) {
    return { ok: false, reason: 'failed', error: (e as Error)?.message }
  }
}

/** Create an order from an accepted quote (accept_action = create_order). */
export async function createOrderFromQuote(p: {
  userId: string; quoteId: string; number: string; contactId: string | null; customer: { name: string; phone: string; email: string }
  currency: string; items: Array<{ name: string; qty: number; unit_price: number }>; total: number
}): Promise<AdapterResult> {
  const f = registry.createOrderFromQuote || fn(await load('commerce'), 'createOrderFromQuote', 'createOrder')
  if (!f) return { ok: false, reason: 'unavailable' }
  try {
    const r = await f({ ...p, source: 'quote' }) as { id?: string; order?: { id?: string } } | null
    return { ok: true, id: String(r?.id || r?.order?.id || '') || undefined }
  } catch (e) {
    return { ok: false, reason: 'failed', error: (e as Error)?.message }
  }
}
