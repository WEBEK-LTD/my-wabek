// Run: node --experimental-strip-types --no-warnings --import ./scripts/ts-test-loader.mjs --test tests/platform-growth/savings.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSummary, clampAvgMinutes, hasData, hoursSaved, keptAfterReminder, monthKey, monthsBackFor, sanitizeHidden, sumByCurrency,
} from '@/lib/platform-growth/savings/core'
import { codKpis } from '@/lib/crm-qw/logic'

test('hours saved = replies × avg minutes ÷ 60', () => {
  assert.equal(hoursSaved(120, 3), 6)
  assert.equal(hoursSaved(7, 2.5), 0.3)
  assert.equal(hoursSaved(0, 3), 0)
  assert.equal(hoursSaved(-5, 3), 0)
})

test('avg handling minutes are clamped', () => {
  assert.equal(clampAvgMinutes('4'), 4)
  assert.equal(clampAvgMinutes(0), 0.5)
  assert.equal(clampAvgMinutes(1000), 120)
  assert.equal(clampAvgMinutes('x'), 3)
})

test('money is summed per currency, zero sums dropped', () => {
  assert.deepEqual(sumByCurrency([
    { currency: 'sar', amount: 100 }, { currency: 'SAR', amount: '50.5' }, { currency: 'USD', amount: 20 }, { currency: 'EUR', amount: 0 }, { currency: null, amount: 3 },
  ]), [{ currency: 'SAR', amount: 150.5 }, { currency: 'USD', amount: 20 }, { currency: '', amount: 3 }])
})

test('COD avoided reuses the crm-qw KPI (cancelled + no answer × cost per failed delivery)', () => {
  const k = codKpis([{ status: 'cancelled', total: 100 }, { status: 'no_answer', total: 50 }, { status: 'confirmed', total: 70 }], 12.5)
  assert.equal(k.cancelled + k.noAnswer, 2)
  assert.equal(k.moneySaved, 25)
})

test('no-show avoided: reminded and then attended or confirmed', () => {
  assert.equal(keptAfterReminder({ status: 'completed', reminders_sent: [1440] }), true)
  assert.equal(keptAfterReminder({ status: 'confirmed', reminders_sent: [120], customer_confirmed_at: '2026-12-01T10:00:00Z' }), true)
  assert.equal(keptAfterReminder({ status: 'confirmed', reminders_sent: [120], customer_confirmed_at: null }), false)
  assert.equal(keptAfterReminder({ status: 'completed', reminders_sent: [] }), false) // no reminder → not credited
  assert.equal(keptAfterReminder({ status: 'no_show', reminders_sent: [1440], customer_confirmed_at: '2026-12-01T10:00:00Z' }), false)
})

test('metrics without data are hidden, hidden metrics too', () => {
  const s = buildSummary('2026-12', [
    { key: 'auto_replies', replies: 0, chatbot: 0, ai: 0, avg_minutes: 3, hours: 0 },
    { key: 'carts', recovered: 2, revenue: [{ currency: 'USD', amount: 80 }] },
    { key: 'receipts', matched: 3, amount: [] },
    null,
  ], ['receipts'])
  assert.deepEqual(s.metrics.map(m => m.key), ['carts'])
  assert.equal(hasData({ key: 'cod', avoided: 0, cancelled: 0, no_answer: 0, cost_per_failed: 5, money_saved: 0, currency: '' }), false)
  assert.deepEqual(sanitizeHidden(['cod', 'nope', 'cod']), ['cod'])
})

test('month keys in the account time zone, last 6 months only', () => {
  const now = new Date('2026-01-01T02:00:00Z') // still 31 Dec in New York
  assert.equal(monthKey(now, 0, 'UTC'), '2026-01')
  assert.equal(monthKey(now, 0, 'America/New_York'), '2025-12')
  assert.equal(monthKey(now, 1, 'UTC'), '2025-12')
  assert.equal(monthKey(now, 5, 'UTC'), '2025-08')
  assert.equal(monthsBackFor('2025-11', now, 'UTC'), 2)
  assert.equal(monthsBackFor('2025-07', now, 'UTC'), null)
  assert.equal(monthsBackFor('bad', now, 'UTC'), null)
})
