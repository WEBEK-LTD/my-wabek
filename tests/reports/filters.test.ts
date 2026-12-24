// Owner, Pipeline and Source in the sales report and in dashboard widgets: a
// figure follows a filter, or it says that it does not.
import '../governance/next-stub.mjs'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { METRICS, fitFilters, ignoredFilters, sanitizeWidgets, starterWidgets, type Widget } from '../../lib/reports/core/widgets'
import { sectionCsv } from '../../lib/reports/export'
import type { Filters, SalesReport } from '../../lib/reports/data'
import { replyRpc } from './reply-stats'

const OWNER = randomUUID(), SARA = randomUUID(), OMAR = randomUUID()
const SALES = randomUUID(), SUPPORT = randomUUID()
const RANGE = { from: '2026-12-01', to: '2026-12-10' }
const at = (day: number, hhmm = '10:00') => `2026-12-${String(day).padStart(2, '0')}T${hhmm}:00.000Z`

const stage = { [SALES]: randomUUID(), [SUPPORT]: randomUUID() }
const deal = (pipeline: string, owner: string, source: string, value: number, p: Row = {}): Row => ({
  id: randomUUID(), user_id: OWNER, title: 'Deal', pipeline_id: pipeline, stage_id: stage[pipeline], value, currency: 'USD', probability: null, status: 'won',
  lost_reason: null, source, owner_member_id: owner, contact_id: null, created_at: at(2), closed_at: at(5), stage_changed_at: null, expected_close_date: null, ...p,
})
/** A question at 10:00 and `who`'s answer `min` minutes later. */
const talk = (who: string, day: number, min: number): Row[] => {
  const contact_id = randomUUID()
  const m = (direction: string, created_at: string, sent_by: string | null) => ({ id: randomUUID(), user_id: OWNER, contact_id, direction, created_at, sent_by, source: 'live_chat', automated: null })
  return [m('inbound', at(day), null), m('outbound', at(day, `10:${String(min).padStart(2, '0')}`), who)]
}
const survey = (agent: string, score: number): Row => ({ id: randomUUID(), user_id: OWNER, kind: 'csat', status: 'answered', score, agent_id: agent, sent_at: at(4) })
const task = (assignee: string): Row => ({ id: randomUUID(), user_id: OWNER, status: 'open', assignee_id: assignee, due_at: null })
/** 350 confirmed orders with 4 lines each: more lines than one answer of the database holds. */
const orders: Row[] = Array.from({ length: 350 }, (_, i) => ({ id: randomUUID(), user_id: OWNER, status: 'confirmed', currency: 'USD', base_currency: 'USD', exchange_rate: 1, total: 40, subtotal: 40, created_at: at(1 + (i % 9)) }))

const tables: Record<string, Row[]> = {
  system_settings: [], report_settings: [], commerce_settings: [], crm_deal_activities: [], crm_attributions: [],
  users: [{ id: OWNER, name: 'Owner', email: 'owner@example.com', timezone: 'UTC' }],
  team_members: [
    { user_id: SARA, owner_id: OWNER, name: 'Sara', email: null, role: 'agent', status: 'active' },
    { user_id: OMAR, owner_id: OWNER, name: 'Omar', email: null, role: 'agent', status: 'active' },
  ],
  crm_pipelines: [{ id: SALES, user_id: OWNER, name: 'Sales', currency: 'USD', is_default: true, position: 0 }, { id: SUPPORT, user_id: OWNER, name: 'Support', currency: 'USD', is_default: false, position: 1 }],
  crm_stages: [SALES, SUPPORT].map(p => ({ id: stage[p], user_id: OWNER, pipeline_id: p, name: 'New', position: 0, probability: 10, color: null })),
  crm_deals: [
    deal(SALES, SARA, 'website', 100), deal(SALES, OMAR, 'import', 200), deal(SUPPORT, OMAR, 'website', 400),
    deal(SALES, SARA, 'whatsapp', 50, { status: 'open', closed_at: null }), deal(SALES, SARA, 'website', 25, { created_at: '2026-11-22T10:00:00.000Z', closed_at: '2026-11-25T10:00:00.000Z' }),
  ],
  crm_tasks: [task(SARA), task(OMAR), task(OMAR)],
  messages: [...talk(SARA, 3, 10), ...talk(OMAR, 3, 30), ...talk(OMAR, 6, 50)],
  helpdesk_surveys: [survey(SARA, 5), survey(OMAR, 2), survey(OMAR, 1)],
  commerce_orders: orders,
  commerce_order_items: orders.flatMap(o => Array.from({ length: 4 }, () => ({ id: randomUUID(), order_id: o.id, product_id: 'cup', name: 'Cup', quantity: 1, line_total: 10 }))),
}

let db: FakeDb
let report: (filters: Filters) => Promise<SalesReport>
let widgets: (ws: Row[], advanced?: boolean) => Promise<Record<string, any>> // eslint-disable-line @typescript-eslint/no-explicit-any

before(async () => {
  db = await startFakeDb(tables, { rpc: { report_reply_stats: a => replyRpc(tables.messages, a) } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'reports-test-secret-0123456789abcdef'
  const { supabaseAdmin } = await import('../../lib/supabase')
  const { buildSalesReport } = await import('../../lib/reports/data')
  const { widgetResults } = await import('../../lib/reports/widget-data')
  const { FULL_ACCESS } = await import('../../lib/governance/scope')
  report = filters => buildSalesReport(supabaseAdmin(), OWNER, { range: RANGE, compare: 'previous', filters, advanced: true })
  widgets = (ws, advanced = true) => widgetResults(supabaseAdmin(), OWNER, sanitizeWidgets(ws), advanced, FULL_ACCESS)
})
after(() => db.close())

test('the source list stays complete whatever is chosen', async () => {
  for (const f of [{}, { source: 'website' }, { owner_id: OMAR }, { pipeline_id: SUPPORT }, { source: 'nothing-like-this' }]) {
    assert.deepEqual((await report(f)).options.sources, ['import', 'website', 'whatsapp'], JSON.stringify(f))
  }
  const site = await report({ source: 'website' })
  assert.deepEqual([site.kpis.revenue.value, site.kpis.revenue.prev, site.by_source], [500, 25, [{ key: 'website', count: 2, value: 500 }]])
  const omar = await report({ owner_id: OMAR, pipeline_id: SALES })
  assert.deepEqual([omar.kpis.revenue.value, omar.pipeline.open_count], [200, 0])
})

test('Owner limits response time, answers, satisfaction and the member list', async () => {
  const everyone = await report({}), sara = await report({ owner_id: SARA })
  assert.deepEqual(everyone.team_response, { avg_response_min: 30, median_response_min: 30, answered: 3, unanswered: 0 })
  assert.deepEqual(everyone.csat, { csat_avg: 2.7, csat_pct: 33.3, answers: 3 })
  assert.deepEqual(everyone.agents!.map(a => a.name).sort(), ['Omar', 'Owner', 'Sara'])
  assert.deepEqual(sara.team_response, { avg_response_min: 10, median_response_min: 10, answered: 1, unanswered: null })
  assert.deepEqual(sara.csat, { csat_avg: 5, csat_pct: 100, answers: 1 })
  assert.deepEqual(sara.agents!.map(a => [a.name, a.conversations, a.revenue]), [['Sara', 1, 100]])
  assert.equal(sara.kpis.open_tasks.value, 1)
})

test('order figures count every order line and name the filters they do not follow', async () => {
  const r = await report({ owner_id: SARA, source: 'website' })
  assert.equal(r.kpis.orders_revenue.value, 14000)
  assert.deepEqual(r.by_product, [{ key: 'cup', name: 'Cup', quantity: 1400, value: 14000 }])
  assert.deepEqual(ignoredFilters('orders_revenue', r.filters), ['owner_id', 'source'])
  assert.deepEqual(ignoredFilters('open_tasks', r.filters), ['source'])
  assert.deepEqual(ignoredFilters('revenue', r.filters), [])
  const line = (csv: string | null, start: string) => csv!.split('\r\n').find(l => l.startsWith(start))
  const summary = sectionCsv(r, 'summary')
  assert.match(summary!, /^\ufeffmetric,value,previous,change_pct,currency,not_filtered_by\r\n/)
  assert.equal(line(summary, 'orders_revenue'), 'orders_revenue,14000,0,,USD,"owner, source"')
  assert.equal(line(summary, 'revenue'), 'revenue,100,25,300,USD,')
  assert.equal(line(sectionCsv(r, 'by_product'), 'Cup'), 'Cup,1400,14000,USD,"owner, source"')
  assert.match(line(sectionCsv(r, 'agents'), 'Sara')!, /"source \(messages, conversations, response, csat\)"$/)
  assert.match(sectionCsv(await report({}), 'summary')!, /^\ufeffmetric,value,previous,change_pct,currency\r\n/)
})

test('stage conversion says which pipeline it covers', async () => {
  const sheet = async (f: Filters) => sectionCsv(await report(f), 'funnel')!.replace('\ufeff', '').split('\r\n').filter(Boolean)
  assert.deepEqual(await sheet({}), ['stage,reached,conversion_pct,pipeline', 'New,3,66.7,Sales', 'Won,2,66.7,Sales'])
  assert.deepEqual(await sheet({ pipeline_id: SUPPORT }), ['stage,reached,conversion_pct,pipeline', 'New,1,100,Support', 'Won,1,100,Support'])
})

test('widgets: a team tile with an owner shows that member', async () => {
  const day = new Date().toISOString().slice(0, 10)
  tables.messages.push(...talk(SARA, 3, 10).concat(talk(OMAR, 3, 30), talk(OMAR, 3, 30)).map(m => ({ ...m, created_at: String(m.created_at).replace('2026-12-03', day) })))
  tables.helpdesk_surveys.push({ ...survey(SARA, 5), sent_at: `${day}T10:00:00.000Z` }, { ...survey(OMAR, 1), sent_at: `${day}T10:00:00.000Z` })
  const tile = (id: string, metric: string, owner_id: string | null): Row => ({ id, metric, viz: 'kpi', filters: { range: '7d', compare: true, owner_id } })
  const r = await widgets([tile('all', 'conversations', null), tile('sara', 'conversations', SARA), tile('time', 'response_time', SARA), tile('csat', 'csat', SARA), tile('tasks', 'open_tasks', OMAR)])
  const week = (who: string | null) => tables.messages.filter(m => m.direction === 'outbound' && (!who || m.sent_by === who) && String(m.created_at) >= new Date(Date.parse(day) - 6 * 86400000).toISOString()).length
  assert.deepEqual([r.all.data.value, r.sara.data.value], [week(null), week(SARA)])
  assert.notEqual(r.all.data.value, r.sara.data.value)
  assert.deepEqual([r.time.data.value, r.csat.data.value, r.tasks.data.value], [10, 100, 2])
})

test('widgets with the same period and filters share one report; only those that ask show a comparison', async () => {
  const ws = (compare: boolean, metric: string, id: string): Row => ({ id, metric, viz: 'kpi', filters: { range: '30d', compare } })
  db.calls.length = 0
  const r = await widgets([ws(true, 'deals_won', 'a'), ws(false, 'deals_won', 'b'), ws(true, 'pipeline_value', 'c'), ws(true, 'conversations', 'd')])
  assert.equal(db.calls.filter(c => c === 'GET crm_deals').length, 1)
  assert.equal(typeof r.a.data.prev, 'number')
  assert.deepEqual([r.b.data.prev, r.b.data.change, r.c.data.prev, r.d.data.prev], [null, null, null, null])
  assert.equal(r.a.data.value, r.b.data.value)
})

test('a widget keeps only what its metric can use, and is locked when the plan lost the filter', async () => {
  const all = { range: '7d' as const, compare: true, pipeline_id: SALES, owner_id: SARA, source: 'website' }
  const kept = (m: string) => Object.entries(fitFilters(m, all)).filter(([k, v]) => k !== 'range' && v).map(([k]) => k)
  assert.deepEqual(kept('revenue'), ['compare', 'pipeline_id', 'owner_id', 'source'])
  assert.deepEqual(kept('pipeline_value'), ['pipeline_id', 'owner_id', 'source'])
  assert.deepEqual(kept('conversations'), ['owner_id'])
  assert.deepEqual(kept('open_tasks'), ['owner_id'])
  assert.deepEqual(kept('orders_revenue'), ['compare'])
  assert.deepEqual(kept('revenue_by_product'), [])
  assert.deepEqual(sanitizeWidgets([{ metric: 'orders_revenue', filters: all }])[0].filters, { range: '7d', compare: true, pipeline_id: null, owner_id: null, source: null })
  assert.deepEqual(starterWidgets(true).filter((w: Widget) => w.filters.compare).map(w => w.metric), ['revenue', 'deals_won', 'win_rate'])

  const r = await widgets([{ id: 'own', metric: 'revenue', viz: 'kpi', filters: { ...all, source: null } }, { id: 'open', metric: 'revenue', viz: 'kpi', filters: { pipeline_id: SALES } }], false)
  assert.deepEqual([r.own.locked, r.open.locked], [true, undefined])
})

test('a metric that offers a comparison has one, and no other does', async () => {
  const { pick } = await import('../../lib/reports/widget-data')
  const r = await report({})
  for (const m of METRICS) for (const viz of m.viz) {
    const d = pick(r, { id: 'x', metric: m.key, viz, w: 3, h: 1, title: null, filters: { range: '30d', compare: true, pipeline_id: null, owner_id: null, source: null } })
    const has = (d.kind === 'kpi' || d.kind === 'series') && d.prev !== null
    // The period before has no closed deal without a value, so every compared figure has one.
    assert.equal(has, m.period === 'compare', `${m.key} as ${viz}`)
  }
})
