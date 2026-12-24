// Run: node --experimental-strip-types --no-warnings --import ./scripts/ts-test-loader.mjs --test tests/reports/*.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDays, autoGranularity, bucketsFor, compareRange, parseRange, pctChange, presetRange, rangeBounds, startOfDayUtc, weekStart, zonedParts,
} from '../../lib/reports/core/dates'
import {
  dealIntervals, pipelineSummary, revenueBy, revenueSeries, sourceKey, stageFunnel, stageVelocity, winSummary,
  type DealRow, type StageRow, type StageChange,
} from '../../lib/reports/core/sales'
import { csatBy } from '../../lib/reports/core/agents'
import { agentStats } from './reply-stats'
import { computeStatement, planFor, sanitizeRules, type CommissionPlan } from '../../lib/reports/core/commission'
import { goalProgress, periodBounds, rank, sanitizeGoal } from '../../lib/reports/core/goals'
import { isStalled, suggestActions, type PersonDay } from '../../lib/reports/core/brief'
import { dueNow, weeklyPeriod } from '../../lib/reports/core/schedule'
import { allowedWidgets, moveItem, sanitizeWidgets, snapWidth, starterWidgets } from '../../lib/reports/core/widgets'
import { csvCell, odataMetadata, odataPage, toCsv, datasetDef, lookerSchema } from '../../lib/reports/core/bi'
import { makeConverter } from '../../lib/reports/core/money'

const same: (a: number, c: string) => number | null = (a, c) => (c === 'USD' ? a : c === 'EUR' ? a * 2 : null)

/* ── dates ── */
test('ranges, comparison and buckets', () => {
  assert.deepEqual(parseRange({}, '2026-12-11'), { from: '2026-11-12', to: '2026-12-11' })
  assert.deepEqual(parseRange({ from: '2026-12-10', to: '2026-12-01' }, '2026-12-11'), { from: '2026-12-01', to: '2026-12-10' })
  assert.deepEqual(parseRange({ from: '2020-01-01', to: '2026-12-11' }, '2026-12-11', 10), { from: '2026-12-02', to: '2026-12-11' })
  assert.deepEqual(compareRange({ from: '2026-12-01', to: '2026-12-10' }, 'previous'), { from: '2026-11-21', to: '2026-11-30' })
  assert.deepEqual(compareRange({ from: '2024-02-29', to: '2024-03-31' }, 'year'), { from: '2023-02-28', to: '2023-03-31' })
  assert.equal(compareRange({ from: '2026-12-01', to: '2026-12-10' }, 'none'), null)
  assert.equal(weekStart('2026-12-13'), '2026-12-07') // Sunday → Monday before
  assert.equal(weekStart('2026-12-07'), '2026-12-07')
  assert.deepEqual(bucketsFor({ from: '2026-11-28', to: '2026-12-02' }, 'day'), ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'])
  assert.deepEqual(bucketsFor({ from: '2026-11-15', to: '2027-01-02' }, 'month'), ['2026-11-01', '2026-12-01', '2027-01-01'])
  assert.equal(autoGranularity({ from: '2026-01-01', to: '2026-01-30' }), 'day')
  assert.equal(autoGranularity({ from: '2026-01-01', to: '2026-04-30' }), 'week')
  assert.equal(autoGranularity({ from: '2025-01-01', to: '2026-04-30' }), 'month')
  assert.deepEqual(presetRange('last_month', '2026-01-15'), { from: '2025-12-01', to: '2025-12-31' })
  assert.deepEqual(presetRange('qtd', '2026-05-20'), { from: '2026-04-01', to: '2026-05-20' })
  assert.equal(pctChange(150, 100), 50)
  assert.equal(pctChange(5, 0), null)
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
})

test('time zones', () => {
  assert.equal(startOfDayUtc('2026-12-11', 'UTC'), '2026-12-11T00:00:00.000Z')
  assert.equal(startOfDayUtc('2026-12-11', 'Africa/Cairo'), '2026-12-10T22:00:00.000Z')
  assert.equal(startOfDayUtc('2026-07-01', 'America/New_York'), '2026-07-01T04:00:00.000Z')
  assert.deepEqual(rangeBounds({ from: '2026-12-01', to: '2026-12-01' }, 'Asia/Riyadh'), { fromIso: '2026-11-30T21:00:00.000Z', toIso: '2026-12-01T21:00:00.000Z' })
  const p = zonedParts('2026-12-11T23:30:00Z', 'Asia/Dubai')
  assert.deepEqual(p, { day: '2026-12-12', hour: 3, weekday: 6 })
  assert.equal(zonedParts('2026-12-11T10:00:00Z', 'Not/AZone').day, '2026-12-11')
})

/* ── sales ── */
const stages: StageRow[] = [
  { id: 's1', pipeline_id: 'p', name: 'New', position: 0, probability: 10 },
  { id: 's2', pipeline_id: 'p', name: 'Proposal', position: 1, probability: 50 },
  { id: 's3', pipeline_id: 'p', name: 'Negotiation', position: 2, probability: 80 },
]
const deal = (o: Partial<DealRow>): DealRow => ({
  id: 'd', pipeline_id: 'p', stage_id: 's1', value: 100, currency: 'USD', probability: null, status: 'open', lost_reason: null, source: 'manual',
  owner_member_id: null, contact_id: null, created_at: '2026-12-01T10:00:00Z', closed_at: null, expected_close_date: null, ...o,
})

test('pipeline value and weighted forecast', () => {
  const ds = [
    deal({ id: 'a', stage_id: 's1', value: 1000, expected_close_date: '2026-12-20' }),
    deal({ id: 'b', stage_id: 's2', value: 200, currency: 'EUR', expected_close_date: '2027-01-05' }),
    deal({ id: 'c', stage_id: 's3', value: 50, probability: 100 }),
    deal({ id: 'd', stage_id: 's3', value: 70, currency: 'XYZ' }),
    deal({ id: 'e', status: 'won', value: 999 }),
    deal({ id: 'f', stage_id: 's1', value: 10, expected_close_date: '2026-12-01' }),
  ]
  const p = pipelineSummary(ds, stages, same, '2026-12-11', 3)
  assert.equal(p.open_count, 5)
  assert.equal(p.unconverted, 1)
  assert.equal(p.open_value, 1000 + 400 + 50 + 10)
  assert.equal(p.weighted_value, 100 + 200 + 50 + 1)
  assert.deepEqual(p.by_stage.map(s => [s.name, s.count, s.value]), [['New', 2, 1010], ['Proposal', 1, 400], ['Negotiation', 2, 50]])
  const fc = Object.fromEntries(p.forecast.map(f => [f.month, f.value]))
  assert.equal(fc['2026-12-01'], 1000)
  assert.equal(fc['2027-01-01'], 400)
  assert.equal(fc.overdue, 10)
  assert.equal(fc.none, 50)
})

test('win rate, cycle and lost reasons', () => {
  const ds = [
    deal({ id: 'a', status: 'won', value: 300, created_at: '2026-12-01T00:00:00Z', closed_at: '2026-12-05T00:00:00Z' }),
    deal({ id: 'b', status: 'won', value: 100, currency: 'EUR', created_at: '2026-12-02T00:00:00Z', closed_at: '2026-12-04T00:00:00Z' }),
    deal({ id: 'c', status: 'lost', lost_reason: 'Too expensive', value: 50, closed_at: '2026-12-06T00:00:00Z' }),
    deal({ id: 'd', status: 'lost', lost_reason: ' too  EXPENSIVE ', value: 50, closed_at: '2026-12-06T00:00:00Z' }),
    deal({ id: 'e', status: 'lost', lost_reason: null, value: 10, closed_at: '2026-12-06T00:00:00Z' }),
    deal({ id: 'f', status: 'won', value: 1, closed_at: '2026-11-01T00:00:00Z' }), // outside
  ]
  const w = winSummary(ds, same, '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z')
  assert.equal(w.won, 2); assert.equal(w.lost, 3); assert.equal(w.win_rate, 40)
  assert.equal(w.won_value, 500); assert.equal(w.avg_deal, 250); assert.equal(w.avg_cycle_days, 3)
  assert.equal(w.lost_reasons[0].count, 2)
  assert.equal(w.lost_reasons[0].reason.toLowerCase().includes('expensive'), true)
  assert.equal(w.lost_reasons[1].reason, '')
  const empty = winSummary([], same, 'a', 'b')
  assert.equal(empty.win_rate, null); assert.equal(empty.avg_deal, null)
})

test('stage history, funnel and velocity', () => {
  const ds = [
    deal({ id: 'a', stage_id: 's3', created_at: '2026-12-01T00:00:00Z' }),
    deal({ id: 'b', stage_id: 's2', created_at: '2026-12-01T00:00:00Z' }),
    deal({ id: 'c', stage_id: 's1', status: 'won', created_at: '2026-12-01T00:00:00Z', closed_at: '2026-12-03T00:00:00Z' }),
    deal({ id: 'd', stage_id: 's1', status: 'lost', created_at: '2026-12-02T00:00:00Z', closed_at: '2026-12-03T00:00:00Z' }),
  ]
  const ch: StageChange[] = [
    { deal_id: 'a', created_at: '2026-12-03T00:00:00Z', data: { from: 's1', to: 's2' } },
    { deal_id: 'a', created_at: '2026-12-07T00:00:00Z', data: { from: 's2', to: 's3' } },
    { deal_id: 'b', created_at: '2026-12-02T00:00:00Z', data: { from: 's1', to: 's2' } },
  ]
  const iv = dealIntervals(ds[0], ch)
  assert.deepEqual(iv.map(i => i.stage_id), ['s1', 's2', 's3'])
  assert.equal(iv[2].end, null)
  const f = stageFunnel('p', ds, stages, ch, '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z')
  assert.deepEqual(f.steps.map(s => s.reached), [4, 3, 2])
  assert.equal(f.steps[0].conversion, 75)
  assert.equal(f.steps[2].conversion, 50) // 1 won of 2 that reached the last stage
  assert.equal(f.won, 1); assert.equal(f.win_conversion, 25)
  const v = stageVelocity(ds, stages, ch, '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z', Date.parse('2026-12-11T00:00:00Z'))
  const s1 = v.find(x => x.stage_id === 's1')!
  // a: 2 days, b: 1 day, c: 2 days (won), d: 1 day (lost)
  assert.equal(s1.samples, 4); assert.equal(s1.avg_days, 1.5); assert.equal(s1.median_days, 1.5)
  const s3 = v.find(x => x.stage_id === 's3')!
  assert.equal(s3.samples, 0); assert.equal(s3.open_now, 1); assert.equal(s3.open_avg_age_days, 4)
})

test('revenue breakdowns and series', () => {
  const ds = [
    deal({ id: 'a', status: 'won', value: 100, source: 'website', owner_member_id: 'm1', closed_at: '2026-12-02T10:00:00Z', created_at: '2026-12-01T10:00:00Z' }),
    deal({ id: 'b', status: 'won', value: 50, currency: 'EUR', source: 'manual', owner_member_id: 'm2', contact_id: 'c1', closed_at: '2026-12-02T23:30:00Z' }),
  ]
  const by = revenueBy(ds, same, '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z', d => sourceKey(d.source, d.contact_id === 'c1' ? 'ctwa_ad' : null))
  assert.deepEqual(by.map(b => [b.key, b.value]), [['website', 100], ['ctwa_ad', 100]])
  const s = revenueSeries(ds, same, { from: '2026-12-01', to: '2026-12-03' }, 'day', iso => iso.slice(0, 10), '2026-12-01T00:00:00Z', '2026-12-04T00:00:00Z')
  assert.deepEqual(s.map(x => x.value), [0, 200, 0])
  assert.deepEqual(s.map(x => x.created), [2, 0, 0])
  assert.equal(sourceKey('Manual', null), 'manual')
  assert.equal(sourceKey('', 'link:instagram'), 'link:instagram')
})

test('currency conversion through the commerce base', () => {
  const c = makeConverter('EUR', 'USD', { EUR: 0.5, EGP: 50 })
  assert.equal(c(10, 'EUR'), 10)
  assert.equal(c(10, 'USD'), 5)
  assert.equal(c(100, 'EGP'), 1)
  assert.equal(c(1, 'GBP'), null)
  const same2 = makeConverter('USD', 'USD', {})
  assert.equal(same2(7, 'usd'), 7)
})

/* ── agents ── */
test('response time per agent', () => {
  const m = (contact_id: string, direction: 'inbound' | 'outbound', at: string, sent_by: string | null = null) => ({ contact_id, direction, created_at: at, sent_by })
  const msgs = [
    m('c1', 'inbound', '2026-12-01T10:00:00Z'), m('c1', 'inbound', '2026-12-01T10:02:00Z'),
    m('c1', 'outbound', '2026-12-01T10:10:00Z', 'u1'), m('c1', 'outbound', '2026-12-01T10:11:00Z', 'u1'),
    m('c2', 'inbound', '2026-12-01T11:00:00Z'), m('c2', 'outbound', '2026-12-01T11:01:00Z'), // bot
    m('c3', 'inbound', '2026-12-01T12:00:00Z'), m('c3', 'outbound', '2026-12-01T12:30:00Z', 'u2'),
    m('c4', 'inbound', '2026-12-01T13:00:00Z'), // still waiting
    m('c5', 'inbound', '2026-11-29T13:00:00Z'), m('c5', 'outbound', '2026-12-01T00:30:00Z', 'u2'), // before range, too late
  ]
  const r = agentStats(msgs, Date.parse('2026-12-01T00:00:00Z'), Date.parse('2026-12-02T00:00:00Z'))
  const u1 = r.agents.find(a => a.member_id === 'u1')!
  assert.equal(u1.messages_sent, 2); assert.equal(u1.conversations, 1); assert.equal(u1.avg_response_min, 10)
  const u2 = r.agents.find(a => a.member_id === 'u2')!
  assert.equal(u2.avg_response_min, 30); assert.equal(u2.messages_sent, 2)
  assert.equal(r.team.answered, 2); assert.equal(r.team.unanswered, 1); assert.equal(r.team.avg_response_min, 20)
  const cs = csatBy([{ kind: 'csat', score: 5, agent_id: 'u1', status: 'answered' }, { kind: 'csat', score: 3, agent_id: 'u1', status: 'answered' }, { kind: 'csat', score: null, agent_id: 'u1', status: 'sent' }, { kind: 'nps', score: 10, agent_id: 'u1', status: 'answered' }])
  assert.deepEqual(cs.get('u1'), { csat_avg: 4, csat_pct: 50, answers: 2 })
})

/* ── commissions ── */
test('commission rules and statements', () => {
  assert.equal(sanitizeRules('percent', { rate: 150 }).ok, false)
  const t = sanitizeRules('tiered', { tiers: [{ from: 10000, rate: 5 }, { from: 5000, rate: 3 }] })
  assert.ok(t.ok && t.rules.tiers![0].from === 0 && t.rules.tiers!.length === 3)
  assert.equal(sanitizeRules('tiered', { tiers: [{ from: 1, rate: 2 }, { from: 1, rate: 3 }] }).ok, false)
  assert.equal(sanitizeRules('product', { products: [{ name: '' }] }).ok, false)
  assert.equal(sanitizeRules('nope', {}).ok, false)

  const lines = [{ id: 'a', title: 'A', closed_at: null, value: 8000 }, { id: 'b', title: 'B', closed_at: null, value: 4000 }]
  const plan = (kind: CommissionPlan['kind'], rules: CommissionPlan['rules']): CommissionPlan => ({ id: 'p', name: 'P', kind, rules, member_ids: [], is_active: true })
  assert.equal(computeStatement(plan('percent', { rate: 5 }), lines).total_commission, 600)
  const tiers = [{ from: 0, rate: 0 }, { from: 5000, rate: 3 }, { from: 10000, rate: 5 }]
  // marginal: 5000×3% + 2000×5% = 250 ; flat: 12000×5% = 600
  const marg = computeStatement(plan('tiered', { mode: 'marginal', tiers }), lines)
  assert.equal(marg.total_commission, 250)
  assert.equal(marg.lines.reduce((s, l) => s + l.commission, 0), 250)
  assert.equal(computeStatement(plan('tiered', { mode: 'flat', tiers }), lines).total_commission, 600)
  const prod = computeStatement(plan('product', { rate: 1, products: [{ product_id: null, name: 'Gold plan', rate: 10 }, { product_id: null, name: 'Setup', fixed: 20 }] }), [
    { id: 'x', title: 'X', closed_at: null, value: 1000, items: [{ name: 'gold  plan', qty: 1, net: 600 }, { name: 'Setup', qty: 2, net: 100 }] },
  ])
  // 600×10% + 2×20 + 300×1% = 103
  assert.equal(prod.total_commission, 103)
  assert.equal(computeStatement(null, lines).total_commission, 0)

  const plans: CommissionPlan[] = [
    { ...plan('percent', { rate: 1 }), id: 'all' },
    { ...plan('percent', { rate: 9 }), id: 'mine', member_ids: ['m1'] },
    { ...plan('percent', { rate: 9 }), id: 'off', member_ids: ['m2'], is_active: false },
  ]
  assert.equal(planFor('m1', plans)!.id, 'mine')
  assert.equal(planFor('m2', plans)!.id, 'all')
})

/* ── goals ── */
test('goal periods, validation, pace and ranking', () => {
  assert.deepEqual(periodBounds('month', '2026-02-10'), { start: '2026-02-01', end: '2026-02-28' })
  assert.deepEqual(periodBounds('quarter', '2026-11-10'), { start: '2026-10-01', end: '2026-12-31' })
  assert.deepEqual(periodBounds('week', '2026-12-11'), { start: '2026-12-07', end: '2026-12-13' })
  const g = sanitizeGoal({ scope: 'team', member_id: null, metric: 'revenue', period: 'month', target: '5000' }, '2026-12-11')
  assert.ok(g.ok && g.goal.period_start === '2026-12-01' && g.goal.target === 5000)
  assert.equal(sanitizeGoal({ scope: 'member', member_id: 'x', metric: 'revenue', period: 'month', target: 1 }, '2026-12-11').ok, false)
  assert.equal(sanitizeGoal({ scope: 'team', member_id: null, metric: 'revenue', period: 'custom', period_start: '2026-12-10', period_end: '2026-12-01', target: 1 }, '2026-12-11').ok, false)
  assert.equal(sanitizeGoal({ scope: 'team', member_id: null, metric: 'x', period: 'month', target: 1 }, '2026-12-11').ok, false)
  assert.equal(sanitizeGoal({ scope: 'team', member_id: null, metric: 'revenue', period: 'month', target: 0 }, '2026-12-11').ok, false)
  const p = goalProgress(500, 1000, '2026-12-01', '2026-12-10', '2026-12-05')
  assert.equal(p.pct, 50); assert.equal(p.expected_pct, 50); assert.equal(p.pace, 'on_track'); assert.equal(p.projected, 1000); assert.equal(p.days_left, 6)
  assert.equal(goalProgress(100, 1000, '2026-12-01', '2026-12-10', '2026-12-08').pace, 'behind')
  assert.equal(goalProgress(1000, 1000, '2026-12-01', '2026-12-10', '2026-12-02').pace, 'done')
  assert.equal(goalProgress(10, 1000, '2026-12-01', '2026-12-10', '2026-12-20').pace, 'missed')
  assert.equal(goalProgress(0, 1000, '2026-12-01', '2026-12-10', '2026-11-20').pace, 'upcoming')
  assert.deepEqual(rank([{ v: 5 }, { v: 9 }, { v: 5 }, { v: 1 }], r => r.v).map(r => r.rank), [1, 2, 2, 4])
})

/* ── brief ── */
test('virtual sales manager suggestions', () => {
  const p = (o: Partial<PersonDay>): PersonDay => ({ member_id: 'm', name: 'Sara', tasks_today: 0, tasks_overdue: 0, appointments_today: 0, hot_leads: 0, unanswered: 0, deals_overdue: 0, deals_stalled: 0, ...o })
  assert.deepEqual(suggestActions([p({})]).map(s => s.code), ['all_clear'])
  const s = suggestActions([p({ member_id: 'a', name: 'Ali', unanswered: 8, tasks_overdue: 1 }), p({ member_id: 'b', name: 'Mona', unanswered: 1, tasks_overdue: 4, hot_leads: 3 })])
  assert.deepEqual(s.map(x => x.code), ['reassign_unanswered', 'clear_overdue_tasks', 'follow_hot_leads'])
  assert.equal(s[0].params.name, 'Ali')
  assert.equal(s[1].params.name, 'Mona')
  const g = suggestActions([p({ goal_pct: 20, goal_expected_pct: 60, goal_days_left: 9 })])
  assert.equal(g[0].code, 'goal_behind')
  assert.equal(suggestActions([p({ unanswered: 2 })], 3)[0].params.n, 5)
  assert.equal(isStalled(10, 2), true)
  assert.equal(isStalled(6, 1), false)
  assert.equal(isStalled(20, 15), false)
})

/* ── schedule ── */
test('weekly report and brief scheduling', () => {
  // Monday 2026-12-14 08:30 in Cairo (06:30 UTC)
  const now = new Date('2026-12-14T06:30:00Z')
  const w = { kind: 'weekly' as const, enabled: true, day_of_week: 1, hour: 8, timezone: 'Africa/Cairo', last_period_key: null }
  assert.deepEqual(dueNow(w, now), { due: true, periodKey: '2026-12-07', localDay: '2026-12-14' })
  assert.equal(dueNow({ ...w, last_period_key: '2026-12-07' }, now).due, false)
  assert.equal(dueNow({ ...w, hour: 9 }, now).due, false)
  assert.equal(dueNow({ ...w, day_of_week: 2 }, now).due, false)
  assert.equal(dueNow({ ...w, enabled: false }, now).due, false)
  const b = { kind: 'brief' as const, enabled: true, day_of_week: 0, hour: 8, timezone: 'Africa/Cairo', last_period_key: '2026-12-13' }
  assert.deepEqual(dueNow(b, now), { due: true, periodKey: '2026-12-14', localDay: '2026-12-14' })
  assert.equal(dueNow({ ...b, last_period_key: '2026-12-14' }, now).due, false)
  assert.deepEqual(weeklyPeriod('2026-12-14'), { from: '2026-12-07', to: '2026-12-13' })
  assert.deepEqual(weeklyPeriod('2026-12-17'), { from: '2026-12-07', to: '2026-12-13' })
})

/* ── widgets ── */
test('dashboard widgets', () => {
  const ws = sanitizeWidgets([
    { id: 'a', metric: 'revenue', viz: 'line', w: 7, h: 9 },
    { id: 'a', metric: 'win_rate', viz: 'pie' },
    { metric: 'nope' },
    { id: 'z', metric: 'stage_funnel', filters: { range: '7d', pipeline_id: 'bad', source: ' Website ' } },
  ])
  assert.equal(ws.length, 3)
  assert.deepEqual([ws[0].w, ws[0].h], [6, 4])
  assert.equal(ws[1].id, 'a_2'); assert.equal(ws[1].viz, 'kpi')
  assert.equal(ws[2].viz, 'funnel'); assert.equal(ws[2].filters.range, '7d'); assert.equal(ws[2].filters.pipeline_id, null); assert.equal(ws[2].filters.source, 'website')
  assert.equal(allowedWidgets(ws, false).length, 2)
  assert.equal(snapWidth(7), 6); assert.equal(snapWidth(3.4), 3); assert.equal(snapWidth(11), 12)
  assert.equal(sanitizeWidgets(Array.from({ length: 40 }, () => ({ metric: 'revenue' }))).length, 24)
  assert.equal(starterWidgets(false).every(w => ['revenue', 'deals_won', 'win_rate', 'pipeline_value', 'lost_reasons'].includes(w.metric)), true)
  assert.deepEqual(moveItem([1, 2, 3, 4], 0, 2), [2, 3, 1, 4])
  assert.deepEqual(moveItem([1, 2, 3], 2, 0), [3, 1, 2])
})

/* ── BI ── */
test('BI feeds: CSV, OData and Looker schema', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`)
  assert.equal(csvCell('+201001234567'), '+201001234567')
  assert.equal(csvCell('a,b'), '"a,b"')
  assert.equal(csvCell(null), '')
  const cols = datasetDef('lost_reasons')!.columns
  assert.equal(toCsv(cols, [{ reason: 'Price', deals: 2, value: 10.5, currency: 'USD' }]), 'reason,deals,value,currency\r\nPrice,2,10.5,USD\r\n')
  const md = odataMetadata()
  assert.match(md, /<EntitySet Name="deals" EntityType="Wabek.Reports.Deals"\/>/)
  assert.match(md, /<Property Name="closed_at" Type="Edm.DateTimeOffset"\/>/)
  const rows = Array.from({ length: 7 }, (_, i) => ({ reason: `r${i}`, deals: i, value: i, currency: 'USD' }))
  const page = odataPage('https://x/api/v1/reports/odata', 'lost_reasons', rows, { top: '3', skip: '3' }, '&from=2026-12-01') as { value: { row: number }[]; '@odata.nextLink': string }
  assert.deepEqual(page.value.map(r => r.row), [4, 5, 6])
  assert.equal(page['@odata.nextLink'], 'https://x/api/v1/reports/odata/lost_reasons?$top=3&$skip=6&from=2026-12-01')
  const last = odataPage('b', 's', rows, { skip: 6 }, '') as Record<string, unknown>
  assert.equal(last['@odata.nextLink'], undefined)
  const ls = lookerSchema(datasetDef('deals')!)
  assert.equal(ls.find(c => c.name === 'value')!.dataType, 'NUMBER')
  assert.equal(ls.find(c => c.name === 'expected_close_date')!.semantics.semanticType, 'YEAR_MONTH_DAY')
})
