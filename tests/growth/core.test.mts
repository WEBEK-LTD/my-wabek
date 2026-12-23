// Run: node --import ./scripts/ts-test-loader.mjs --test tests/growth/*.test.mts  (Node 22.18+: TypeScript types are stripped)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeQuoteTotals, formatQuoteNumber, isExpired, quoteFigures, sanitizeItems } from '../../lib/growth/core/quote-math.ts'
import { cartReport } from '../../lib/growth/core/cart-report.ts'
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

test('quote totals: the decimals of the currency, tax rounded once', () => {
  const tnd = computeQuoteTotals([{ name: 'Oil', qty: 3, unit_price: 0.125, tax_pct: 19 }], 'fixed', 0.05, 'TND')
  assert.deepEqual([tnd.subtotal, tnd.discount_total, tnd.tax_total, tnd.total], [0.375, 0.05, 0.062, 0.387])
  const line = { name: 'A', qty: 1, unit_price: 0.1, tax_pct: 15 } // 0.015 each, 0.045 together
  const three = computeQuoteTotals([line, line, line])
  assert.deepEqual([three.tax_total, three.total], [0.05, 0.35])
})

test('quote number and expiry', () => {
  assert.equal(formatQuoteNumber('Q-', 7), 'Q-0007')
  assert.equal(formatQuoteNumber('عرض-', 12345), 'عرض-12345')
  assert.equal(formatQuoteNumber('<b>', 1), 'b0001')
  assert.equal(isExpired('2026-01-01', new Date('2026-01-01T20:00:00Z')), false)
  assert.equal(isExpired('2026-01-01', new Date('2026-01-02T00:00:01Z')), true)
  assert.equal(isExpired(null), false)
})

test('quote figures: every quote in one status, money per currency', () => {
  const q = (status: string, currency: string, total: unknown, valid_until: string | null = null, view_count = 0) => ({ status, currency, total, valid_until, view_count })
  const f = quoteFigures([
    q('sent', 'SAR', 500, '2026-12-09', 2), q('sent', 'SAR', '1000.10', '2026-12-10'), q('viewed', 'USD', 1000, null, 3),
    q('accepted', 'SAR', 0.1, '2026-01-01', 1), q('accepted', 'SAR', 0.2), q('draft', 'SAR', 70, null, 4),
  ], new Date('2026-12-10T12:00:00Z'))
  assert.deepEqual(f.by_status, { expired: 1, sent: 1, viewed: 1, accepted: 2, draft: 1 })
  assert.deepEqual([f.total, f.sent, f.viewed], [6, 5, 3])
  assert.deepEqual(f.by_currency, [{ currency: 'SAR', quotes: 5, open_value: 1000.1, accepted_value: 0.3 }, { currency: 'USD', quotes: 1, open_value: 1000, accepted_value: 0 }])
})

test('cart report: currencies are never added up, a cart without one counts in the main one', () => {
  const g = (source: string, currency: string | null, carts: number, value: number, recovered = 0, revenue = 0) => ({ source, currency, carts, value, recovered, revenue, reminded: carts / 2, reminders: carts, open: 1 })
  const { stats, daily } = cartReport({
    groups: [g('woocommerce', 'USD', 10, 900, 1, 80), g('wix', 'SAR', 60, 6000, 20, 2000.5), g('api', null, 10, 100, 2, 50)],
    daily: [{ day: '2026-12-01', currency: 'SAR', revenue: 1000 }, { day: '2026-12-01', currency: null, revenue: 50 }, { day: '2026-12-01', currency: 'USD', revenue: 80 }, { day: '2026-12-02', currency: 'SAR', revenue: 1000.5 }],
  })
  assert.deepEqual(stats.revenue_by_currency, [{ currency: 'SAR', value: 2050.5 }, { currency: 'USD', value: 80 }])
  assert.deepEqual(stats.abandoned_by_currency, [{ currency: 'SAR', value: 6100 }, { currency: 'USD', value: 900 }])
  assert.deepEqual([stats.abandoned, stats.reminded, stats.recovered, stats.recovery_rate, stats.open], [80, 40, 23, 57.5, 3])
  assert.deepEqual(stats.by_source.map(s => [s.source, s.carts, s.revenue_by_currency.map(a => a.value)]), [['woocommerce', 10, [0, 80]], ['wix', 60, [2000.5, 0]], ['api', 10, [50, 0]]])
  assert.deepEqual(daily, [{ date: '2026-12-01', revenue: 1050 }, { date: '2026-12-02', revenue: 1000.5 }])
  assert.deepEqual(cartReport({ groups: [], daily: [] }).stats.revenue_by_currency, [{ currency: null, value: 0 }])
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

test('loyalty: the words an account added mean "balance", however they are written', () => {
  const own = { balance: ['Stars', 'نجومي', 'مكافأة 5', ' '] }
  for (const m of ['stars', 'STARS!', ' Stars ', 'نُجُومي', 'نجومى؟', 'مكافاه ٥', 'مـكافأة ۵']) assert.deepEqual(parseLoyaltyCommand(m, own), { kind: 'balance' }, m)
  for (const m of ['my stars are gone', 'star', 'مكافأة 6', '!']) assert.equal(parseLoyaltyCommand(m, own), null, m)
  assert.equal(parseLoyaltyCommand('stars'), null)
  assert.deepEqual(parseLoyaltyCommand('مُكافآت', own), { kind: 'rewards' })
  assert.deepEqual(parseLoyaltyCommand('استبدال #٢', own), { kind: 'redeem', index: 2 })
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

test('empty placeholders leave no gap', () => {
  const none = { name: '', points: 5, link: 'https://x.co/a.b?c=1' }
  assert.equal(renderTemplate('Hello {{name}}, you have {{points}} points.', none), 'Hello, you have 5 points.')
  assert.equal(renderTemplate('Thank you, {{name}}! Bye.', none), 'Thank you! Bye.')
  assert.equal(renderTemplate('شكرًا يا {{name}}! رصيدك {{points}}، نراك.', none), 'شكرًا! رصيدك 5، نراك.')
  assert.equal(renderTemplate('{{name}}, look: {{link}}', none), 'look: https://x.co/a.b?c=1')
  assert.equal(renderTemplate('Quote ({{total}}). Valid until {{valid_until}}. Open {{link}}', none), 'Quote. Open https://x.co/a.b?c=1')
  assert.equal(renderTemplate('In your cart:\n{{items}}\n\nOrder: {{link}}', none), 'In your cart.\n\nOrder: https://x.co/a.b?c=1')
  // Nothing changes when the values are there, whatever they contain.
  assert.equal(renderTemplate('Hi {{name}}! Until {{expires}}.', { name: 'A. {{b}}', expires: '2027-01-02' }), 'Hi A. {{b}}! Until 2027-01-02.')
})

test('a keyword is answered in its own language, a word of two languages in the customer’s', async () => {
  const { commandLang } = await import('../../lib/growth/core/loyalty-core.ts')
  assert.deepEqual(['mes points', 'cadeaux', 'échanger 2'].map(w => commandLang(w, 'en')), ['fr', 'fr', 'fr'])
  assert.deepEqual(['bakiye', 'odul', 'kullan 1'].map(w => commandLang(w, 'en')), ['tr', 'tr', 'tr'])
  assert.deepEqual([commandLang('points', 'fr'), commandLang('points', 'en'), commandLang('points', 'ar'), commandLang('نقاط', 'fr'), commandLang('stars', 'tr')], ['fr', 'en', 'en', 'ar', 'tr'])
})

test('digits: only of phone numbers; made-up order numbers are not shown', async () => {
  const { digits, madeUpRef, shownEntry } = await import('../../lib/growth/core/loyalty-core.ts')
  assert.deepEqual(['+20 100-555', '٠١٠٠', '123456789012345@lid', '966500000001@s.whatsapp.net', 'x-ig-17841400', null].map(digits), ['20100555', '0100', '', '966500000001', '', ''])
  assert.deepEqual([madeUpRef('a-1'), 'manual:1734950000000', 'manual:77', 'woocommerce:5'].map(order_ref => shownEntry({ order_ref }).order_ref), [null, null, 'manual:77', 'woocommerce:5'])
})

test('cart plan: order of the reminders, the end, and a late reminder', async () => {
  const { cartReminderAfter, cartStepsProblem } = await import('../../lib/growth/core/schedule.ts')
  const steps = (...m: number[]) => m.map(delay_minutes => ({ delay_minutes, message: {} }))
  assert.equal(cartStepsProblem(steps(60, 1440), 7), null)
  assert.deepEqual(cartStepsProblem(steps(60, 1440, 1440), 7), { code: 'cart_steps_order', step: 3 })
  assert.deepEqual(cartStepsProblem(steps(60, 7 * 1440), 7), { code: 'cart_step_after_stop', step: 2 })
  const at = (s: string) => new Date(`2026-01-0${s}:00Z`), next = (now: string, step = 0) => cartReminderAfter(at('1T10:00'), step, steps(60, 1440, 4320), 3, at(now))?.toISOString()
  assert.equal(next('1T11:05'), '2026-01-02T10:00:00.000Z') // on time: as planned
  assert.equal(next('2T09:00'), '2026-01-03T08:00:00.000Z') // 22 hours late: the same pause again
  assert.equal(next('5T09:00', 2), undefined)
})
