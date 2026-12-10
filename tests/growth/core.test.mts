// Run: node --test tests/growth/*.test.mts  (Node 22.18+: TypeScript types are stripped)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeQuoteTotals, formatQuoteNumber, isExpired, sanitizeItems } from '../../lib/growth/core/quote-math.ts'
import { checkCoupon, normalizeCode, parseLoyaltyCommand, pointsForPurchase, randomCouponCode } from '../../lib/growth/core/loyalty-core.ts'
import {
  daysUntil, isBirthdayToday, isInactive, nextCartReminderAt, parseMonthDay, partsInZone, reviewRoute, sanitizeCartSteps,
} from '../../lib/growth/core/schedule.ts'
import { renderTemplate, firstName } from '../../lib/growth/core/text.ts'

test('quote totals: lines, line discount, tax', () => {
  const t = computeQuoteTotals([
    { name: 'Design', qty: 2, unit_price: 100, tax_pct: 15 },
    { name: 'Hosting', qty: 1, unit_price: 50, discount_pct: 10, tax_pct: 0 },
  ])
  assert.equal(t.subtotal, 245)
  assert.equal(t.discount_total, 0)
  assert.equal(t.tax_total, 30)
  assert.equal(t.total, 275)
})

test('quote totals: quote discount is applied before tax, proportionally', () => {
  const t = computeQuoteTotals([{ name: 'A', qty: 1, unit_price: 100, tax_pct: 10 }, { name: 'B', qty: 1, unit_price: 100, tax_pct: 0 }], 'percent', 10)
  assert.equal(t.subtotal, 200)
  assert.equal(t.discount_total, 20)
  assert.equal(t.tax_total, 9) // (100 - 10) × 10%
  assert.equal(t.total, 189)
})

test('quote totals: fixed discount never exceeds subtotal; bad input ignored', () => {
  const t = computeQuoteTotals([{ name: 'A', qty: '2', unit_price: '9.999' }, { name: '', qty: 1, unit_price: 5 }, null, 'x'], 'fixed', 1000)
  assert.equal(t.items.length, 1)
  assert.equal(t.items[0].unit_price, 10)
  assert.equal(t.subtotal, 20)
  assert.equal(t.discount_total, 20)
  assert.equal(t.total, 0)
  assert.deepEqual(sanitizeItems('nope'), [])
  assert.equal(computeQuoteTotals([{ name: 'neg', qty: -3, unit_price: -5 }]).total, 0)
})

test('quote number and expiry', () => {
  assert.equal(formatQuoteNumber('Q-', 7), 'Q-0007')
  assert.equal(formatQuoteNumber('عرض-', 12345), 'عرض-12345')
  assert.equal(formatQuoteNumber('<b>', 1), 'b0001')
  assert.equal(isExpired('2026-01-01', new Date('2026-01-01T20:00:00Z')), false)
  assert.equal(isExpired('2026-01-01', new Date('2026-01-02T00:00:01Z')), true)
  assert.equal(isExpired(null), false)
})

test('coupon codes and checks', () => {
  assert.equal(normalizeCode(' summer 10 '), 'SUMMER10')
  assert.equal(normalizeCode('a'), null)
  assert.equal(normalizeCode('bad code!'), null)
  const base = { code: 'SAVE10', discount_type: 'percent' as const, discount_value: 10 }
  assert.deepEqual(checkCoupon(base, { orderAmount: 200 }), { ok: true, discount: 20 })
  assert.deepEqual(checkCoupon({ ...base, discount_type: 'fixed', discount_value: 50 }, { orderAmount: 30 }), { ok: true, discount: 30 })
  const now = new Date('2026-06-01T00:00:00Z')
  assert.deepEqual(checkCoupon({ ...base, expires_at: '2026-05-01T00:00:00Z' }, { orderAmount: 1, now }), { ok: false, reason: 'expired' })
  assert.deepEqual(checkCoupon({ ...base, starts_at: '2026-07-01T00:00:00Z' }, { orderAmount: 1, now }), { ok: false, reason: 'not_started' })
  assert.deepEqual(checkCoupon({ ...base, max_redemptions: 5, redemptions_count: 5 }, { orderAmount: 1 }), { ok: false, reason: 'used_up' })
  assert.deepEqual(checkCoupon({ ...base, per_customer_limit: 1 }, { orderAmount: 1, customerUses: 1 }), { ok: false, reason: 'customer_limit' })
  assert.deepEqual(checkCoupon({ ...base, min_order: 100 }, { orderAmount: 99 }), { ok: false, reason: 'min_order' })
  assert.deepEqual(checkCoupon({ ...base, phone: '+20 100 000' }, { orderAmount: 10, phone: '20100001' }), { ok: false, reason: 'not_yours' })
  assert.deepEqual(checkCoupon({ ...base, is_active: false }, { orderAmount: 10 }), { ok: false, reason: 'inactive' })
  assert.match(randomCouponCode('reward', () => 0.5), /^REWARD-[A-Z2-9]{6}$/)
})

test('points per purchase', () => {
  assert.equal(pointsForPurchase(99.9, { points_per_unit: 1 }), 99)
  assert.equal(pointsForPurchase(10, { points_per_unit: 0.1 }), 1)
  assert.equal(pointsForPurchase(50, { points_per_unit: 1, min_order: 100 }), 0)
  assert.equal(pointsForPurchase(-5, { points_per_unit: 1 }), 0)
})

test('loyalty keywords (en / ar / tr / fr, Arabic digits)', () => {
  assert.deepEqual(parseLoyaltyCommand('Points'), { kind: 'balance' })
  assert.deepEqual(parseLoyaltyCommand('رصيدي؟'), { kind: 'balance' })
  assert.deepEqual(parseLoyaltyCommand('puan'), { kind: 'balance' })
  assert.deepEqual(parseLoyaltyCommand('المكافآت'), { kind: 'rewards' })
  assert.deepEqual(parseLoyaltyCommand('redeem 2'), { kind: 'redeem', index: 2 })
  assert.deepEqual(parseLoyaltyCommand('استبدال ٣'), { kind: 'redeem', index: 3 })
  assert.deepEqual(parseLoyaltyCommand('invite'), { kind: 'referral' })
  assert.equal(parseLoyaltyCommand('how many points do I have on my last order please'), null)
  assert.equal(parseLoyaltyCommand('hello'), null)
  assert.deepEqual(parseLoyaltyCommand('stars', { balance: ['Stars'] }), { kind: 'balance' })
})

test('cart reminder schedule', () => {
  const steps = sanitizeCartSteps([{ delay_minutes: 60 }, { delay_minutes: 30 }, { delay_minutes: 1440 }, { delay_minutes: 4320 }, { delay_minutes: 9000 }])
  assert.deepEqual(steps.map(s => s.delay_minutes), [60, 1440, 4320])
  const t0 = '2026-01-01T00:00:00Z'
  assert.equal(nextCartReminderAt(t0, 0, steps)?.toISOString(), '2026-01-01T01:00:00.000Z')
  assert.equal(nextCartReminderAt(t0, 2, steps)?.toISOString(), '2026-01-04T00:00:00.000Z')
  assert.equal(nextCartReminderAt(t0, 3, steps), null)
  assert.equal(nextCartReminderAt(t0, 1, steps, 1), null) // plan allows one reminder
  assert.deepEqual(sanitizeCartSteps([{ delay_minutes: 1 }]).map(s => s.delay_minutes), [15])
})

test('birthdays, renewals, win-back, review routing', () => {
  assert.deepEqual(parseMonthDay('1990-03-25'), { month: 3, day: 25 })
  assert.deepEqual(parseMonthDay('25/03/1990'), { month: 3, day: 25 })
  assert.deepEqual(parseMonthDay('25-03'), { month: 3, day: 25 })
  assert.equal(parseMonthDay('1990-02-30'), null)
  assert.equal(parseMonthDay('soon'), null)
  assert.equal(isBirthdayToday({ month: 2, day: 29 }, { year: 2027, month: 2, day: 28 }), true)
  assert.equal(isBirthdayToday({ month: 2, day: 29 }, { year: 2028, month: 2, day: 28 }), false)
  assert.equal(daysUntil('2026-01-10', { year: 2026, month: 1, day: 3 }), 7)
  assert.equal(daysUntil('x', { year: 2026, month: 1, day: 3 }), null)
  const now = new Date('2026-03-01T00:00:00Z')
  assert.equal(isInactive('2026-01-01T00:00:00Z', 30, now), true)
  assert.equal(isInactive('2026-02-20T00:00:00Z', 30, now), false)
  assert.equal(isInactive(null, 30, now), false)
  assert.equal(reviewRoute(5, 4), 'google')
  assert.equal(reviewRoute(3, 4), 'feedback')
  assert.equal(reviewRoute(4, 0), 'google')
  const p = partsInZone(new Date('2026-01-01T22:30:00Z'), 'Asia/Riyadh')
  assert.deepEqual(p, { year: 2026, month: 1, day: 2, hour: 1 })
  assert.equal(partsInZone(new Date('2026-01-01T22:30:00Z'), 'Not/AZone').hour, 22)
})

test('template rendering', () => {
  assert.equal(renderTemplate('Hi {{name}}!\n\n{{missing}}\n\nYou have {{ points }} points', { name: 'Sara', points: 120 }), 'Hi Sara!\n\nYou have 120 points')
  assert.equal(firstName('  Sara Ali '), 'Sara')
})

test('random codes use the safe alphabet', async () => {
  const { randomCode } = await import('../../lib/growth/core/loyalty-core.ts')
  for (let i = 0; i < 50; i++) assert.match(randomCode(7), /^[A-HJ-NP-Z2-9]{7}$/)
})

test('bidi runs for the quote PDF', async () => {
  const { bidiRuns } = await import('../../lib/growth/core/bidi.ts')
  assert.deepEqual(bidiRuns('Total 120 SAR'), [{ text: 'Total 120 SAR', rtl: false }])
  assert.deepEqual(bidiRuns('الإجمالي 120 ريال', true), [{ text: 'الإجمالي ', rtl: true }, { text: '120', rtl: false }, { text: ' ريال', rtl: true }])
  // Brackets in RTL runs are mirrored; a sign before digits stays with the number.
  assert.deepEqual(bidiRuns('الخصم (5%)', true), [{ text: 'الخصم )', rtl: true }, { text: '5%', rtl: false }, { text: '(', rtl: true }])
  assert.deepEqual(bidiRuns('-166.73', true), [{ text: '-166.73', rtl: false }])
  // Arabic-Indic digits become Latin digits; bidi marks are dropped.
  assert.deepEqual(bidiRuns('‏١٢٣'), [{ text: '123', rtl: false }])
})

test('deal / order adapters: unavailable until registered, then called', async () => {
  const a = await import('../../lib/growth/adapters.ts')
  const input = { userId: 'u', dealId: 'd1', amount: 10, currency: 'SAR', quoteId: 'q' }
  assert.deepEqual(await a.markDealWon(input), { ok: false, reason: 'unavailable' })
  let got: unknown = null
  a.registerGrowthAdapters({ markDealWon: async p => { got = p; return { id: 'd1' } }, createOrderFromQuote: async () => { throw new Error('stock') } })
  assert.deepEqual(await a.markDealWon(input), { ok: true, id: 'd1' })
  assert.deepEqual(got, input)
  const r = await a.createOrderFromQuote({ userId: 'u', quoteId: 'q', number: 'Q-1', contactId: null, customer: { name: '', phone: '1', email: '' }, currency: 'SAR', items: [], total: 0 })
  assert.deepEqual(r, { ok: false, reason: 'failed', error: 'stock' })
})
