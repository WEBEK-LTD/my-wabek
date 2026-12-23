import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeTotals, roundMoney, splitInstallments, openInstallments, rateFor, rebaseRates, toBase, listPrice, needsDiscountApproval, paymentStatusFor, formatMoney, wholeLine, settledAmount,
} from '../money'

test('roundMoney rounds half away from zero per currency', () => {
  assert.equal(roundMoney(1.005, 'USD'), 1.01)
  assert.equal(roundMoney(2.0005, 'KWD'), 2.001)
  assert.equal(roundMoney(-1.005, 'EGP'), -1.01)
  assert.equal(roundMoney(1234.5, 'IQD'), 1235)
})

test('VAT inclusive: VAT is extracted from the price', () => {
  const t = computeTotals({ lines: [{ unitPrice: 115, quantity: 2 }], currency: 'SAR', vatRate: 15, pricesIncludeVat: true })
  assert.deepEqual([t.subtotal, t.vatTotal, t.total], [230, 30, 230])
})

test('VAT exclusive: VAT is added on top, discount before VAT, delivery taxed', () => {
  const t = computeTotals({ lines: [{ unitPrice: 100, quantity: 1 }], currency: 'EGP', vatRate: 14, pricesIncludeVat: false, discountPct: 10, deliveryFee: 50 })
  // goods 90 + delivery 50 = 140; VAT 14% = 19.6
  assert.equal(t.discountTotal, 10)
  assert.equal(t.vatTotal, 19.6)
  assert.equal(t.total, 159.6)
})

test('a discount given as an amount wins over the percentage and never exceeds the goods', () => {
  const base = { lines: [{ unitPrice: 100, quantity: 2 }], currency: 'SAR', vatRate: 15, pricesIncludeVat: false, discountPct: 50 }
  const t = computeTotals({ ...base, discountTotal: 20 })
  assert.deepEqual([t.subtotal, t.discountTotal, t.vatTotal, t.total], [200, 20, 27, 207])
  assert.equal(computeTotals({ ...base, discountTotal: 500 }).total, 0)
})

test('recalculating from the stored discount gives the same totals', () => {
  for (const discountPct of [7.5, 12.35, 33.3]) for (const pricesIncludeVat of [true, false]) {
    const base = { lines: [{ unitPrice: 19.99, quantity: 3 }, { unitPrice: 4.35, quantity: 7, vatRate: 5 }], currency: 'EGP', vatRate: 14, pricesIncludeVat, deliveryFee: 35 }
    const t = computeTotals({ ...base, discountPct })
    assert.deepEqual(computeTotals({ ...base, discountTotal: t.discountTotal }), t)
  }
})

test('VAT the customer already agreed to is taken as it is', () => {
  const t = computeTotals({ lines: [{ unitPrice: 33.33, quantity: 3 }], currency: 'USD', vatRate: 0, pricesIncludeVat: false, vatTotal: 15.01 })
  assert.deepEqual([t.vatTotal, t.total], [15.01, 115])
})

test('a line without a whole quantity becomes one piece at the same total', () => {
  assert.deepEqual(wholeLine('Work', 2.5, 250, 'SAR'), { name: 'Work (× 2.5)', quantity: 1, unit_price: 250 })
  assert.deepEqual(wholeLine('Set', 3, 10, 'USD'), { name: 'Set (× 3)', quantity: 1, unit_price: 10 })
  assert.deepEqual(wholeLine('Oil', 3, 0.375, 'KWD'), { name: 'Oil', quantity: 3, unit_price: 0.125 })
})

test('mixed VAT rates per line', () => {
  const t = computeTotals({
    lines: [{ unitPrice: 100, quantity: 1, vatRate: 0 }, { unitPrice: 100, quantity: 1 }],
    currency: 'AED', vatRate: 5, pricesIncludeVat: false,
  })
  assert.equal(t.vatTotal, 5)
  assert.equal(t.total, 205)
})

test('quantities are whole and non-negative, prices non-negative', () => {
  const t = computeTotals({ lines: [{ unitPrice: -5, quantity: 3 }, { unitPrice: 10, quantity: 2.7 }], currency: 'USD', vatRate: 0, pricesIncludeVat: true })
  assert.equal(t.subtotal, 20)
})

test('splitInstallments sums exactly to the total', () => {
  const parts = splitInstallments(100, 3, 'USD')
  assert.deepEqual(parts, [33.34, 33.33, 33.33])
  assert.equal(Math.round(parts.reduce((a, b) => a + b, 0) * 100) / 100, 100)
  const kwd = splitInstallments(10, 3, 'KWD')
  assert.equal(Math.round(kwd.reduce((a, b) => a + b, 0) * 1000) / 1000, 10)
})

test('money from outside the plan covers the earliest installments', () => {
  assert.deepEqual(openInstallments([100, 100, 100], 300, 'USD'), [100, 100, 100])
  assert.deepEqual(openInstallments([100, 100, 100], 150, 'USD'), [0, 50, 100])
  assert.deepEqual(openInstallments([100, 100, 100], 0, 'USD'), [0, 0, 0])
  assert.deepEqual(openInstallments([100, 100], 230, 'USD'), [100, 100]) // a delivery fee was added after the plan
  assert.deepEqual(openInstallments([3.334, 3.333, 3.333], 5, 'KWD'), [0, 1.667, 3.333])
})

test('Tunisian dinars have three decimals, Algerian dinars two', () => {
  assert.equal(roundMoney(1.0005, 'TND'), 1.001)
  assert.equal(roundMoney(1.005, 'DZD'), 1.01)
})

test('exchange rates: base is 1, unknown is null, conversion to base', () => {
  assert.equal(rateFor('USD', 'USD', {}), 1)
  assert.equal(rateFor('EGP', 'USD', { EGP: 48.5 }), 48.5)
  assert.equal(rateFor('SAR', 'USD', { EGP: 48.5 }), null)
  assert.equal(toBase(97, 48.5, 'USD'), 2)
})

test('another base currency: the rates give the same conversions, or cannot be converted', () => {
  const old = { EGP: 48.5, SAR: 3.75 }
  const rates = rebaseRates(old, 'USD', 'SAR')
  assert.deepEqual(Object.keys(rates).sort(), ['EGP', 'USD'])
  assert.equal(roundMoney(100 / rateFor('EGP', 'SAR', rates), 'SAR'), roundMoney(100 / 48.5 * 3.75, 'SAR'))
  assert.equal(roundMoney(100 / rateFor('USD', 'SAR', rates), 'SAR'), 375)
  assert.equal(rebaseRates(old, 'USD', 'KWD'), null)
})

test('price lists: fixed price wins over percentage', () => {
  assert.equal(listPrice(200, { discountPct: 15, currency: 'SAR' }), 170)
  assert.equal(listPrice(200, { fixed: 150, discountPct: 15, currency: 'SAR' }), 150)
})

test('discount approval threshold', () => {
  assert.equal(needsDiscountApproval(25, 20), true)
  assert.equal(needsDiscountApproval(20, 20), false)
  assert.equal(needsDiscountApproval(90, 0), false)
})

test('payment status from amount paid', () => {
  assert.equal(paymentStatusFor(0, 100), 'unpaid')
  assert.equal(paymentStatusFor(50, 100), 'partially_paid')
  assert.equal(paymentStatusFor(99.996, 100), 'paid')
})

test('a card payment rounded to hundredths settles the whole request, a smaller one only its part', () => {
  assert.equal(settledAmount(10.124, 10.12), 10.124) // KWD at Stripe
  assert.equal(settledAmount(10.125, 10.13), 10.125)
  assert.equal(settledAmount(1000, 1050), 1000)
  assert.equal(settledAmount(100, 99.99), 99.99)
  assert.equal(settledAmount(1000, null), 1000)
})

test('formatMoney uses Latin digits in Arabic', () => {
  assert.match(formatMoney(1250.5, 'EGP', 'ar'), /1,250\.50|1٬250٫50|1250/)
  assert.ok(!/[٠-٩]/.test(formatMoney(1250.5, 'EGP', 'ar')))
})
