// Meta per-message pricing (from 1 July 2025 Meta bills each delivered
// template message by category and the recipient's market). Pure.
//
// The rate table lives in public.messaging_rates (admin-editable). SEED_RATES
// below is what migration 130 inserts: USD list prices from Meta's published
// rate card, rounded to 4 decimals and marked `verify` — the platform admin
// must check them against the current card on developers.facebook.com
// (WhatsApp → Pricing) before relying on them for billing decisions.

import { ALL_MARKETS, marketOfPhone } from './countries'

export type PricingCategory = 'marketing' | 'utility' | 'authentication' | 'authentication_international' | 'service'
export const PRICING_CATEGORIES: PricingCategory[] = ['marketing', 'utility', 'authentication', 'authentication_international', 'service']

export interface Rate { market: string; category: PricingCategory; price: number; currency: string; verify?: boolean }

// [market, marketing, utility, authentication, authentication_international|null]
const SEED: Array<[string, number, number, number, number | null]> = [
  ['AR', 0.0618, 0.0260, 0.0260, null], ['BR', 0.0625, 0.0068, 0.0068, null], ['CL', 0.0889, 0.0200, 0.0200, null],
  ['CO', 0.0125, 0.0008, 0.0008, null], ['EG', 0.1073, 0.0036, 0.0036, 0.0650], ['FR', 0.0859, 0.0300, 0.0300, null],
  ['DE', 0.1365, 0.0456, 0.0636, null], ['IN', 0.0107, 0.0014, 0.0014, 0.0280], ['ID', 0.0411, 0.0250, 0.0250, 0.1360],
  ['IL', 0.0353, 0.0053, 0.0053, null], ['IT', 0.0691, 0.0300, 0.0300, null], ['MY', 0.0860, 0.0140, 0.0140, 0.0418],
  ['MX', 0.0305, 0.0085, 0.0085, null], ['NL', 0.1597, 0.0500, 0.0500, null], ['NG', 0.0516, 0.0067, 0.0067, 0.0750],
  ['PK', 0.0473, 0.0054, 0.0054, 0.0750], ['PE', 0.0703, 0.0200, 0.0200, null], ['RU', 0.0802, 0.0400, 0.0400, null],
  ['SA', 0.0455, 0.0107, 0.0107, 0.0598], ['ZA', 0.0379, 0.0076, 0.0076, 0.0200], ['ES', 0.0615, 0.0200, 0.0200, null],
  ['TR', 0.0109, 0.0053, 0.0053, null], ['AE', 0.0384, 0.0157, 0.0157, 0.0598], ['GB', 0.0529, 0.0220, 0.0220, null],
  ['NORTH_AMERICA', 0.0250, 0.0040, 0.0040, null], ['REST_OF_AFRICA', 0.0225, 0.0040, 0.0040, null],
  ['REST_OF_ASIA_PACIFIC', 0.0732, 0.0113, 0.0113, null], ['REST_OF_CEE', 0.0860, 0.0212, 0.0212, null],
  ['REST_OF_LATAM', 0.0740, 0.0113, 0.0113, null], ['REST_OF_MIDDLE_EAST', 0.0341, 0.0091, 0.0091, null],
  ['REST_OF_WESTERN_EUROPE', 0.0592, 0.0171, 0.0171, null], ['OTHER', 0.0604, 0.0077, 0.0077, null],
]

export const SEED_RATES: Rate[] = SEED.flatMap(([market, mk, ut, au, ai]) => [
  { market, category: 'marketing' as const, price: mk, currency: 'USD', verify: true },
  { market, category: 'utility' as const, price: ut, currency: 'USD', verify: true },
  { market, category: 'authentication' as const, price: au, currency: 'USD', verify: true },
  ...(ai !== null ? [{ market, category: 'authentication_international' as const, price: ai, currency: 'USD', verify: true }] : []),
  // Service (free-form replies inside the 24h window) is free.
  { market, category: 'service' as const, price: 0, currency: 'USD', verify: true },
])

export type RateBook = Map<string, Rate>
const rk = (market: string, category: string) => `${market}|${category}`

export function rateBook(rates: Rate[]): RateBook {
  const m: RateBook = new Map()
  for (const r of rates) if (ALL_MARKETS.includes(r.market) && PRICING_CATEGORIES.includes(r.category)) m.set(rk(r.market, r.category), r)
  return m
}

export function normCategory(v: unknown): PricingCategory {
  const s = String(v || '').toLowerCase().replace(/[^a-z_]/g, '')
  if (s === 'marketing' || s === 'marketing_lite') return 'marketing'
  if (s === 'utility') return 'utility'
  if (s === 'authentication') return 'authentication'
  if (s === 'authentication_international') return 'authentication_international'
  return s === 'service' || s === 'referral_conversion' ? 'service' : 'marketing'
}

/** Price of one message. authentication_international falls back to authentication when the market has none. */
export function priceFor(book: RateBook, market: string, category: PricingCategory): number {
  const r = book.get(rk(market, category))
    || (category === 'authentication_international' ? book.get(rk(market, 'authentication')) : undefined)
    || book.get(rk('OTHER', category))
  return r ? Number(r.price) || 0 : 0
}

export interface StatusPricing { billable?: boolean; pricing_model?: string; category?: string; type?: string }

/**
 * Cost of a delivered message from the `pricing` object of a status webhook.
 * Free when Meta says it is not billable or the type is a free one
 * (free_customer_service, free_entry_point).
 */
export function costFromStatus(book: RateBook, recipient: unknown, pricing: StatusPricing | null | undefined): { amount: number; market: string; category: PricingCategory; billable: boolean } {
  const market = marketOfPhone(recipient)
  const category = normCategory(pricing?.category)
  const type = String(pricing?.type || '').toLowerCase()
  const billable = pricing?.billable !== false && !type.startsWith('free')
  return { amount: billable ? priceFor(book, market, category) : 0, market, category, billable }
}

/** Estimate for an audience: counts per market × the category's price. */
export function estimateCost(book: RateBook, perMarket: Record<string, number>, category: PricingCategory): { total: number; lines: Array<{ market: string; count: number; unit: number; amount: number }> } {
  const lines = Object.entries(perMarket)
    .filter(([, n]) => n > 0)
    .map(([market, count]) => { const unit = priceFor(book, market, category); return { market, count, unit, amount: round6(unit * count) } })
    .sort((a, b) => b.amount - a.amount)
  return { total: round6(lines.reduce((s, l) => s + l.amount, 0)), lines }
}

export function countMarkets(phones: Iterable<unknown>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const p of phones) { const m = marketOfPhone(p); out[m] = (out[m] || 0) + 1 }
  return out
}

export const round6 = (n: number) => Math.round(n * 1e6) / 1e6

/** Budget state: how much is left and whether a send of `next` would exceed it. */
export function budgetCheck(budget: number | null | undefined, spent: number, next = 0): { capped: boolean; remaining: number | null; pct: number | null } {
  if (budget === null || budget === undefined || !(budget > 0)) return { capped: false, remaining: null, pct: null }
  const remaining = round6(budget - spent)
  return { capped: spent + next > budget + 1e-9, remaining, pct: Math.round((spent / budget) * 100) }
}
