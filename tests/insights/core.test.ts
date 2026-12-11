import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  quintileScores, rfmSegment, scoreRfm, computeClv, computeChurnRisk, churnLevel, forecastRevenue,
  runsInWindow, nextMonthStart, RFM_SEGMENTS, DAY_MS, type ChurnInput,
} from '../../lib/insights/core'

const NOW = Date.UTC(2026, 11, 11)

test('quintile scores spread 1–5 and share ties', () => {
  assert.deepEqual(quintileScores([10, 20, 30, 40, 50]), [1, 2, 3, 4, 5])
  assert.deepEqual(quintileScores([10, 20, 30, 40, 50], false), [5, 4, 3, 2, 1])
  assert.deepEqual(quintileScores([7]), [3])
  assert.deepEqual(quintileScores([]), [])
  assert.deepEqual(quintileScores([1, 1, 1, 2]), [1, 1, 1, 5])
  const two = quintileScores([5, 100])
  assert.deepEqual(two, [1, 5])
})

test('rfm segment rules cover the whole grid', () => {
  for (let r = 1; r <= 5; r++) for (let f = 1; f <= 5; f++) for (let m = 1; m <= 5; m++) {
    assert.ok((RFM_SEGMENTS as readonly string[]).includes(rfmSegment(r, f, m)))
  }
  assert.equal(rfmSegment(5, 5, 5), 'champions')
  assert.equal(rfmSegment(1, 5, 5), 'cant_lose')
  assert.equal(rfmSegment(3, 3, 4), 'loyal')
  assert.equal(rfmSegment(5, 1, 1), 'new_customers')
  assert.equal(rfmSegment(4, 2, 2), 'potential_loyalists')
  assert.equal(rfmSegment(4, 1, 1), 'promising')
  assert.equal(rfmSegment(3, 2, 2), 'need_attention')
  assert.equal(rfmSegment(3, 1, 1), 'about_to_sleep')
  assert.equal(rfmSegment(2, 3, 2), 'at_risk')
  assert.equal(rfmSegment(2, 1, 1), 'hibernating')
  assert.equal(rfmSegment(1, 2, 3), 'hibernating')
  assert.equal(rfmSegment(1, 1, 1), 'lost')
})

test('scoreRfm ranks customers', () => {
  const s = scoreRfm([
    { id: 'a', recencyDays: 2, orders: 12, revenue: 2400 },
    { id: 'b', recencyDays: 400, orders: 1, revenue: 20 },
    { id: 'c', recencyDays: 30, orders: 3, revenue: 300 },
  ])
  assert.equal(s.get('a')!.segment, 'champions')
  assert.equal(s.get('b')!.segment, 'lost')
  assert.equal(s.get('c')!.r, 3)
})

test('clv: historical and predicted', () => {
  const c = computeClv({ orders: 4, revenue: 400, firstOrderAt: NOW - 365 * DAY_MS, lastOrderAt: NOW - 10 * DAY_MS, churnRisk: 20, now: NOW })
  assert.equal(c.historical, 400)
  assert.equal(c.avgOrderValue, 100)
  assert.equal(c.ordersPerYear, 4)
  assert.equal(c.predicted12m, 320)
  const one = computeClv({ orders: 1, revenue: 50, firstOrderAt: NOW - 2 * DAY_MS, lastOrderAt: NOW - 2 * DAY_MS, churnRisk: 0, now: NOW })
  assert.equal(one.ordersPerYear, 1)
  assert.equal(one.predicted12m, 50)
  const none = computeClv({ orders: 0, revenue: 0, firstOrderAt: NOW, lastOrderAt: NOW, churnRisk: 100, now: NOW })
  assert.equal(none.predicted12m, 0)
})

const base: ChurnInput = {
  orders: 5, lastOrderAt: NOW - 10 * DAY_MS, avgGapDays: 30, orders90: 3, ordersPrev90: 2,
  inbound30: 4, inbound31to90: 6, lastInboundAt: NOW - 3 * DAY_MS, openTickets: 0, breachedTickets: 0, survey: null, now: NOW,
}

test('churn: a regular, recent, chatty customer is low risk', () => {
  const r = computeChurnRisk(base)
  assert.equal(r.level, 'low')
  assert.ok(r.drivers.some(d => d.key === 'recent_order' && d.points < 0))
})

test('churn: overdue, fewer orders, silent, unhappy, open tickets is high risk with drivers', () => {
  const r = computeChurnRisk({
    ...base, lastOrderAt: NOW - 120 * DAY_MS, orders90: 0, ordersPrev90: 3, inbound30: 0, inbound31to90: 10,
    lastInboundAt: NOW - 70 * DAY_MS, openTickets: 3, breachedTickets: 1, survey: { kind: 'csat', score: 1 },
  })
  assert.equal(r.score, 100)
  assert.equal(r.level, 'high')
  const keys = r.drivers.map(d => d.key)
  for (const k of ['very_overdue', 'fewer_orders', 'replies_dropped', 'gone_quiet', 'open_tickets', 'sla_breached', 'low_satisfaction']) assert.ok(keys.includes(k as never), k)
  assert.equal(r.drivers[0].key, 'very_overdue')
  assert.equal(r.drivers.find(d => d.key === 'open_tickets')!.points, 16)
})

test('churn: single old order and NPS', () => {
  const r = computeChurnRisk({ ...base, orders: 1, avgGapDays: null, lastOrderAt: NOW - 100 * DAY_MS, orders90: 0, ordersPrev90: 1, survey: { kind: 'nps', score: 10 } })
  assert.ok(r.drivers.some(d => d.key === 'single_old_order'))
  assert.ok(r.drivers.some(d => d.key === 'happy_customer'))
  assert.equal(churnLevel(35), 'medium')
  assert.equal(churnLevel(60), 'high')
  assert.equal(churnLevel(34), 'low')
})

test('subscription runs in a month', () => {
  const from = Date.UTC(2027, 0, 1), to = Date.UTC(2027, 1, 1)
  assert.equal(runsInWindow({ unit: 'week', count: 1, nextRunOn: '2026-12-30' }, from, to), 4)
  assert.equal(runsInWindow({ unit: 'month', count: 1, nextRunOn: '2026-12-15' }, from, to), 1)
  assert.equal(runsInWindow({ unit: 'month', count: 3, nextRunOn: '2026-12-15' }, from, to), 0)
  assert.equal(runsInWindow({ unit: 'day', count: 10, nextRunOn: '2027-01-01' }, from, to), 4)
  assert.equal(runsInWindow({ unit: 'month', count: 1, nextRunOn: 'bad' }, from, to), 0)
  assert.equal(nextMonthStart(new Date(Date.UTC(2026, 11, 11))), '2027-01-01')
})

test('forecast = run-rate + weighted pipeline + recurring, with a band', () => {
  const f = forecastRevenue({
    monthlyRevenue: [800, 1000, 1200, 900, 1100, 1000],
    deals: [
      { value: 1000, probability: 50, expectedClose: '2027-01-20' },
      { value: 500, probability: 100, expectedClose: '2026-12-01' },
      { value: 9999, probability: 90, expectedClose: '2027-03-01' },
      { value: 300, probability: 50, expectedClose: null },
    ],
    subscriptions: [{ amount: 40, unit: 'month', count: 1, nextRunOn: '2026-12-20' }],
    monthStart: '2027-01-01',
  })
  assert.equal(f.parts.run_rate, 1000)
  assert.equal(f.parts.pipeline, 1000)
  assert.equal(f.parts.recurring, 40)
  assert.equal(f.total, 2040)
  assert.ok(f.low < f.total && f.high > f.total)
  assert.equal(f.counts.undated_deals, 1)
  assert.equal(f.counts.deals, 2)
  assert.ok(f.drivers.some(d => d.key === 'undated_deals'))
  assert.equal(f.trend, 0)
})

test('forecast with no history has no band from run-rate', () => {
  const f = forecastRevenue({ monthlyRevenue: [], deals: [], subscriptions: [], monthStart: '2027-01-01' })
  assert.equal(f.total, 0)
  assert.equal(f.low, 0)
  assert.equal(f.high, 0)
  assert.ok(f.drivers.some(d => d.key === 'few_months'))
})
