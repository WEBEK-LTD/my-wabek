// Cart recovery figures from cart_recovery_totals() (migration 462) — pure (no imports; unit-tested).
// Money is never added up across currencies: one amount per currency, the one of most carts first.

export interface CartGroup { source: string; currency: string | null; carts: number; value: number; reminded: number; reminders: number; open: number; recovered: number; revenue: number }
export interface CartTotals { groups: CartGroup[]; daily: Array<{ day: string; currency: string | null; revenue: number }> }

export const CART_SOURCES = ['woocommerce', 'wix', 'api'] as const

export function cartReport({ groups, daily }: CartTotals) {
  const sum = (rows: CartGroup[], k: Exclude<keyof CartGroup, 'source' | 'currency'>) => Math.round(rows.reduce((s, g) => s + (Number(g[k]) || 0), 0) * 100) / 100
  const inCurrency = (c: string | null) => groups.filter(g => g.currency === c)
  const currencies: Array<string | null> = [...new Set(groups.map(g => g.currency))].filter(Boolean)
    .sort((a, b) => sum(inCurrency(b), 'carts') - sum(inCurrency(a), 'carts'))
  const main = currencies[0] || null
  // A cart without a currency counts in the main one, as the list shows it.
  const amounts = (rows: CartGroup[], k: 'value' | 'revenue') =>
    (currencies.length ? currencies : [null]).map(currency => ({ currency, value: sum(rows.filter(g => (g.currency || main) === currency), k) }))
  const reminded = sum(groups, 'reminded'), recovered = sum(groups, 'recovered')
  const abandoned_by_currency = amounts(groups, 'value'), revenue_by_currency = amounts(groups, 'revenue')
  return {
    stats: {
      abandoned: sum(groups, 'carts'), reminded, recovered,
      reminders_sent: sum(groups, 'reminders'), open: sum(groups, 'open'),
      recovery_rate: reminded ? Math.round((recovered / reminded) * 1000) / 10 : 0,
      currency: main, abandoned_by_currency, revenue_by_currency,
      abandoned_value: abandoned_by_currency[0].value, recovered_revenue: revenue_by_currency[0].value,
      by_source: CART_SOURCES.map(source => {
        const rows = groups.filter(g => g.source === source), revenue_by_currency = amounts(rows, 'revenue')
        return { source, carts: sum(rows, 'carts'), recovered: sum(rows, 'recovered'), revenue: revenue_by_currency[0].value, revenue_by_currency }
      }),
    },
    /** Recovered revenue per day in the main currency. */
    daily: Object.entries(daily.filter(d => (d.currency || main) === main).reduce<Record<string, number>>((m, d) => { m[d.day] = (m[d.day] || 0) + Number(d.revenue); return m }, {}))
      .map(([date, revenue]) => ({ date, revenue: Math.round(revenue * 100) / 100 })),
  }
}
