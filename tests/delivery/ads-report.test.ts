// Ads & ROI against an in-memory PostgREST: every row is counted, a sale once,
// and money of different currencies is never added.
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '11111111-1111-4111-8111-111111111111'
const touch = (contact_id: string, source_id: string) => ({ id: `t-${contact_id}`, user_id: OWNER, contact_id, kind: 'ctwa', source_type: 'ad', source_id, first_touch: true, created_at: '2026-11-05T10:00:00Z' })
const order = (id: string, contact_id: string, o: Row) => ({ id, user_id: OWNER, contact_id, external_id: null, status: 'confirmed', payment_status: 'unpaid', currency: 'EGP', created_at: '2026-11-06T10:00:00Z', ...o })
const deal = (id: string, contact_id: string, o: Row) => ({ id, user_id: OWNER, contact_id, status: 'won', is_sample: false, currency: 'EGP', closed_at: '2026-11-07T10:00:00Z', ...o })

const tables: Record<string, Row[]> = {
  crm_attributions: ['a', 'b', 'c', 'd'].map(c => touch(c, c === 'd' ? 'ad2' : 'ad1')),
  crm_wa_links: [], crm_ads: [],
  // 90 days of 12 ads: more rows than one answer of the database holds
  crm_ad_costs: [
    ...Array.from({ length: 1500 }, (_, i) => ({ id: `c${String(i).padStart(5, '0')}`, user_id: OWNER, source_key: 'ad:ad1', period_start: '2026-11-05', period_end: '2026-11-05', amount: 1, currency: 'EGP' })),
    { id: 'usd', user_id: OWNER, source_key: 'ad:ad2', period_start: '2026-11-05', period_end: '2026-11-05', amount: 100, currency: 'USD' },
  ],
  crm_orders: [
    order('o1', 'a', { total: 3000, external_id: '77' }),
    order('o2', 'd', { total: 5000 }),
    order('o3', 'b', { total: 9000, created_at: '2026-11-01T10:00:00Z' }), // bought before the ad
    order('o4', 'b', { total: 9000, status: 'cancelled' }),
  ],
  commerce_orders: [order('s1', 'a', { total: 3000, external_id: '77' })], // the same store order
  crm_deals: [deal('d1', 'a', { value: 3000 }), deal('d2', 'b', { value: 1500 }), deal('d3', 'c', { value: 800, status: 'open', closed_at: null })],
  quotes: [],
}

describe('ads report', () => {
  let db: FakeDb
  let build: typeof import('../../lib/crm-qw/reports').buildReport
  let client: ReturnType<typeof createClient>
  before(async () => {
    db = await startFakeDb(tables)
    client = createClient(db.url, 'service-role-test')
    build = (await import('../../lib/crm-qw/reports')).buildReport
  })
  after(() => db.close())
  const report = (currency = 'EGP', conversion: 'confirmed_or_paid' | 'paid' = 'confirmed_or_paid') =>
    build(client as never, OWNER, { from: '2026-11-01', to: '2026-11-30', tz: 'UTC', fromIso: '2026-11-01T00:00:00.000Z', toIso: '2026-12-01T00:00:00.000Z', group: 'source', settings: { currency, conversion } })

  test('all spend, and a sale recorded in three places once', async () => {
    const ad1 = (await report()).rows.find(r => r.key === 'ad:ad1')!
    assert.deepEqual([ad1.leads, ad1.conversions, ad1.revenue, ad1.cost, ad1.roas, ad1.cpl], [3, 2, 4500, 1500, 3, 500])
  })

  test('spend in dollars and sales in pounds: both amounts, no ROAS', async () => {
    const r = await report()
    const ad2 = r.rows.find(x => x.key === 'ad:ad2')!
    assert.deepEqual([ad2.revenueTotals, ad2.costTotals], [[{ currency: 'EGP', amount: 5000 }], [{ currency: 'USD', amount: 100 }]])
    assert.deepEqual([ad2.roas, ad2.roi, ad2.cpl], [null, null, 100])
    assert.deepEqual(r.totals.costTotals, [{ currency: 'EGP', amount: 1500 }, { currency: 'USD', amount: 100 }])
    assert.deepEqual([r.totals.roas, r.totals.cpl], [null, null])
  })

  test('"paid" counts won deals and paid orders only', async () => {
    const r = await report('EGP', 'paid')
    assert.deepEqual([r.totals.conversions, r.totals.revenue], [2, 4500])
  })

  test('without a report currency the one of the spend is used', async () => {
    assert.equal((await report('')).currency, 'EGP')
  })
})
