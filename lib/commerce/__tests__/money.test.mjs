import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeTotals, roundMoney, splitInstallments, rateFor, toBase, listPrice, needsDiscountApproval, paymentStatusFor, formatMoney,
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

test('exchange rates: base is 1, unknown is null, conversion to base', () => {
  assert.equal(rateFor('USD', 'USD', {}), 1)
  assert.equal(rateFor('EGP', 'USD', { EGP: 48.5 }), 48.5)
  assert.equal(rateFor('SAR', 'USD', { EGP: 48.5 }), null)
  assert.equal(toBase(97, 48.5, 'USD'), 2)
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

test('formatMoney uses Latin digits in Arabic', () => {
  assert.match(formatMoney(1250.5, 'EGP', 'ar'), /1,250\.50|1٬250٫50|1250/)
  assert.ok(!/[٠-٩]/.test(formatMoney(1250.5, 'EGP', 'ar')))
})
