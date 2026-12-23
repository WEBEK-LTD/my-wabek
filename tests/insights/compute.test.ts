// Customer insights against a stand-in database: node scripts/run-ts-tests.mjs tests/insights
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const USER = '11111111-1111-4111-8111-111111111111'
const customer = (i: number) => `22222222-2222-4222-8222-${String(i).padStart(12, '0')}`
const GONE = '33333333-3333-4333-8333-333333333333'
const OTHER = '44444444-4444-4444-8444-444444444444'

describe('customer insights', () => {
  const rows = Array.from({ length: 2500 }, (_, i) => ({
    contact_id: customer(i), orders_count: 1 + (i % 5), revenue: 100, first_order_at: '2026-01-01T00:00:00Z', last_order_at: '2026-11-01T00:00:00Z', orders_90: 1, orders_prev_90: 0,
  }))
  const rpc: Record<string, (args: Row) => unknown> = {
    insights_contact_stats: () => ({ customers: rows, messages: [], support: [] }),
    insights_monthly_revenue: () => [],
    insights_apply_contacts: () => 0,
  }
  const old = new Date(Date.now() - 86400_000).toISOString()
  const tables: Record<string, Row[]> = {
    users: [{ id: USER, role: 'user', plan_id: 'pro', plan_expires_at: new Date(Date.now() + 1e9).toISOString(), is_active: true }],
    plans: [{ id: 'pro', name: 'Pro', allow_churn_forecast: true, allow_rfm: true }],
    crm_customer_insights: [{ id: 'a', user_id: USER, contact_id: customer(2000), computed_at: old }, { id: 'b', user_id: USER, contact_id: GONE, computed_at: old }],
    crm_insight_runs: [], crm_insights_settings: [], commerce_settings: [], crm_deals: [], commerce_subscriptions: [], contacts: [],
  }
  let db: FakeDb
  let computeInsights: typeof import('../../lib/insights/compute').computeInsights
  let runScheduledInsights: typeof import('../../lib/insights/compute').runScheduledInsights

  before(async () => {
    db = await startFakeDb(tables, { rpc })
    process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
    ;({ computeInsights, runScheduledInsights } = await import('../../lib/insights/compute'))
  })
  after(() => db.close())

  test('a failed read leaves the stored customers as they are', async () => {
    const stats = rpc.insights_contact_stats
    delete rpc.insights_contact_stats
    await assert.rejects(computeInsights(USER))
    rpc.insights_contact_stats = stats
    assert.deepEqual(tables.crm_customer_insights.map(r => r.contact_id), [customer(2000), GONE])
  })

  test('every customer is analysed, also beyond the first 1000', async () => {
    const run = await computeInsights(USER)
    assert.equal(run.customers, 2500)
    assert.equal(run.stats.revenue_total, 250_000)
    assert.equal(tables.crm_customer_insights.length, 2500)
    assert.equal(tables.crm_customer_insights.some(r => r.contact_id === GONE), false) // has no orders any more
  })

  test('the nightly run also reaches an account behind the newest 1000 runs', async () => {
    const run = (id: string, user_id: string, secondsAgo: number) => ({ id, user_id, created_at: new Date(Date.now() - secondsAgo * 1000).toISOString() })
    tables.crm_insight_runs = [...Array.from({ length: 1000 }, (_, i) => run(`r${i}`, OTHER, i)), run('last', USER, 2 * 86400)]
    assert.deepEqual(await runScheduledInsights(Date.now() + 20_000), { accounts: 1, failed: 0 })
  })
})
