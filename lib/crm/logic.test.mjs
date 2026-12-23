// Unit tests for lib/crm/logic.ts (pure CRM rules).
// Run: node --experimental-strip-types --test lib/crm/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseMoney, parseCurrency, parseDateOnly, parseProbability, parseColor, cleanText, validateDealInput,
  positionBetween, needsRenumber, moveInList, effectiveProbability, countDeal, currencyTotals, dealSums,
  diffDealActivities, statusChange, limitAllows, planLimit, defaultPipelineTemplate, isUuid,
} from './logic.ts'

const U1 = '11111111-1111-4111-8111-111111111111'
const U2 = '22222222-2222-4222-8222-222222222222'

test('parseMoney', () => {
  assert.equal(parseMoney(1250.555), 1250.56)
  assert.equal(parseMoney('1,250.5'), 1250.5)
  assert.equal(parseMoney('0'), 0)
  assert.equal(parseMoney(-1), null)
  assert.equal(parseMoney('12.345'), null)
  assert.equal(parseMoney('abc'), null)
  assert.equal(parseMoney(Infinity), null)
  assert.equal(parseMoney(1e13), null)
  assert.equal(parseMoney(null), null)
})

test('parseCurrency / parseDateOnly / parseProbability / parseColor', () => {
  assert.equal(parseCurrency(' sar '), 'SAR')
  assert.equal(parseCurrency('EURO'), null)
  assert.equal(parseDateOnly('2026-02-28'), '2026-02-28')
  assert.equal(parseDateOnly('2026-02-30'), null)
  assert.equal(parseDateOnly('2026-12-10T10:00:00Z'), '2026-12-10')
  assert.equal(parseDateOnly('10/12/2026'), null)
  assert.equal(parseProbability('55.4'), 55)
  assert.equal(parseProbability(101), null)
  assert.equal(parseProbability(''), null)
  assert.equal(parseColor('#14b8a6'), '#14B8A6')
  assert.equal(parseColor('red'), null)
  assert.equal(cleanText('  hi\u0007 there ', 50), 'hi there')
  assert.equal(cleanText('   ', 50), null)
  assert.ok(isUuid(U1))
  assert.ok(!isUuid('nope'))
})

test('validateDealInput: create requires a title', () => {
  const r = validateDealInput({ value: 10 }, false)
  assert.equal(r.ok, false)
  assert.deepEqual(r.errors.map(e => e.field), ['title'])
})

test('validateDealInput: parses and clears fields', () => {
  const r = validateDealInput({
    title: '  Website redesign ', value: '1500', currency: 'usd', probability: '', expected_close_date: '2027-01-15',
    owner_member_id: U1, contact_id: '', source: 'Inbox', notes: '  ', unknown: 'x',
  }, false)
  assert.equal(r.ok, true)
  assert.deepEqual(r.values, {
    title: 'Website redesign', value: 1500, currency: 'USD', probability: null, expected_close_date: '2027-01-15',
    owner_member_id: U1, contact_id: null, source: 'inbox', notes: null,
  })
})

test('validateDealInput: partial update collects every error', () => {
  const r = validateDealInput({ value: -5, currency: 'X', stage_id: 'bad', title: 'a'.repeat(201) }, true)
  assert.equal(r.ok, false)
  assert.deepEqual(r.errors.map(e => e.field).sort(), ['currency', 'stage_id', 'title', 'value'])
  assert.equal(validateDealInput({}, true).ok, true)
})

test('positionBetween', () => {
  assert.equal(positionBetween(null, null), 1024)
  assert.equal(positionBetween(1024, null), 2048)
  assert.equal(positionBetween(null, 1024), 0)
  assert.equal(positionBetween(1024, 2048), 1536)
  assert.ok(positionBetween(2048, 1024) > 2048)
  assert.equal(needsRenumber([1, 2, 3]), false)
  assert.equal(needsRenumber([1, 1 + 1e-9]), true)
})

test('moveInList', () => {
  assert.deepEqual(moveInList(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd'])
  assert.deepEqual(moveInList(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b'])
  assert.deepEqual(moveInList(['a', 'b'], 5, 0), ['a', 'b'])
})

test('effectiveProbability', () => {
  assert.equal(effectiveProbability({ status: 'won', probability: 10 }, { probability: 50 }), 100)
  assert.equal(effectiveProbability({ status: 'lost', probability: 10 }, null), 0)
  assert.equal(effectiveProbability({ status: 'open', probability: null }, { probability: 40 }), 40)
  assert.equal(effectiveProbability({ status: 'open', probability: 70 }, { probability: 40 }), 70)
})

test('deal totals never mix currencies', () => {
  const stages = [{ id: 's1', probability: 50 }, { id: 's2', probability: 10 }]
  const deals = [
    { stage_id: 's1', value: 100, currency: 'USD', probability: null, status: 'open' },
    { stage_id: 's1', value: 50.25, currency: 'USD', probability: 100, status: 'open' },
    { stage_id: 's1', value: 999, currency: 'EUR', probability: null, status: 'open' },
    { stage_id: 's2', value: 10, currency: 'USD', probability: null, status: 'open' },
    { stage_id: 'gone', value: 10, currency: 'USD', probability: null, status: 'open' },
  ]
  const sums = dealSums(deals, stages)
  const of = id => sums.filter(s => s.stage_id === id)
  assert.deepEqual(of('s1'), [
    { stage_id: 's1', currency: 'USD', count: 2, value: 150.25, weighted: 100.25 },
    { stage_id: 's1', currency: 'EUR', count: 1, value: 999, weighted: 499.5 },
  ])
  assert.deepEqual(of('s2'), [{ stage_id: 's2', currency: 'USD', count: 1, value: 10, weighted: 1 }])
  assert.deepEqual(currencyTotals(sums, 'USD').map(t => [t.currency, t.count, t.value]), [['USD', 4, 170.25], ['EUR', 1, 999]])
  assert.deepEqual(currencyTotals(sums, 'EUR').map(t => t.currency), ['EUR', 'USD'])
  assert.deepEqual(currencyTotals([], 'SAR'), [])
  // A card that is moved takes its amount along; an empty line disappears.
  const moved = countDeal(countDeal(sums, deals[3], stages, -1), { ...deals[3], stage_id: 's1' }, stages)
  assert.deepEqual(moved.filter(s => s.stage_id === 's2'), [])
  assert.deepEqual(moved.find(s => s.stage_id === 's1' && s.currency === 'USD'), { stage_id: 's1', currency: 'USD', count: 3, value: 160.25, weighted: 105.25 })
})

test('diffDealActivities', () => {
  const before = { stage_id: 's1', value: 100, currency: 'USD', status: 'open', owner_member_id: null, lost_reason: null, title: 'A', notes: null }
  const after = { stage_id: 's2', value: 200, currency: 'USD', status: 'lost', owner_member_id: U2, lost_reason: 'Price', title: 'B', notes: null }
  const names = { s1: 'Lead', s2: 'Proposal' }
  const d = diffDealActivities(before, after, id => names[id])
  assert.deepEqual(d.map(x => x.type), ['stage_changed', 'value_changed', 'status_changed', 'owner_changed', 'updated'])
  assert.deepEqual(d[0].data, { from: 's1', to: 's2', from_name: 'Lead', to_name: 'Proposal' })
  assert.deepEqual(d[2].data, { from: 'open', to: 'lost', lost_reason: 'Price' })
  assert.deepEqual(d[4].data, { fields: ['title'] })
  assert.deepEqual(diffDealActivities(before, { ...before }), [])
})

test('statusChange', () => {
  const now = new Date('2026-12-10T12:00:00Z')
  assert.deepEqual(statusChange('won', 'ignored', now), { status: 'won', closed_at: now.toISOString(), lost_reason: null })
  assert.deepEqual(statusChange('lost', 'Too expensive', now), { status: 'lost', closed_at: now.toISOString(), lost_reason: 'Too expensive' })
  assert.deepEqual(statusChange('open', 'x', now), { status: 'open', closed_at: null, lost_reason: null })
})

test('plan limits', () => {
  assert.equal(limitAllows(-1, 1e9), true)
  assert.equal(limitAllows(0, 0), false)
  assert.equal(limitAllows(10, 9), true)
  assert.equal(limitAllows(10, 10), false)
  assert.equal(limitAllows(10, 8, 3), false)
  assert.equal(planLimit(undefined, 2), 2)
  assert.equal(planLimit('5', 2), 5)
  assert.equal(planLimit(-1, 2), -1)
  assert.equal(planLimit('x', 2), 2)
})

test('defaultPipelineTemplate', () => {
  const ar = defaultPipelineTemplate('ar')
  assert.equal(ar.stages.length, 5)
  assert.equal(ar.stages[0].position, 0)
  assert.ok(ar.stages.every((s, i, a) => i === 0 || s.probability > a[i - 1].probability))
  assert.equal(defaultPipelineTemplate('xx').name, 'Sales pipeline')
})
