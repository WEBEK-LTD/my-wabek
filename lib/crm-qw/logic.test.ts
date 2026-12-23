// @ts-nocheck — run by node (type stripping), not part of the Next.js type check
// Run: node --test --experimental-strip-types lib/crm-qw/logic.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizePhone, parseCodPayload, codPayload, scoreOrderRisk, codKpis,
  parseAmount, parseReceiptJson, matchReceipt, decideReceipt, AUTO_MATCH_FLOOR,
  extractLinkRef, prefilledWithTag, waMeUrl, newLinkCode, parseReferral, roiRow, proratedCost, renderTemplate,
} from './logic.ts'

test('normalizePhone', () => {
  assert.equal(normalizePhone('+20 100 123 4567'), '201001234567')
  assert.equal(normalizePhone('00971501234567'), '971501234567')
  assert.equal(normalizePhone('01001234567'), null)
  assert.equal(normalizePhone('01001234567', '20'), '201001234567')
  assert.equal(normalizePhone('٠١٠٠١٢٣٤٥٦٧', '+20'), '201001234567')
  assert.equal(normalizePhone('201001234567@s.whatsapp.net'), '201001234567')
  assert.equal(normalizePhone('123'), null)
  assert.equal(normalizePhone(null), null)
})

test('COD payloads round-trip', () => {
  const id = '3f1c2b9a-1d2e-4f5a-8b9c-0123456789ab'
  assert.deepEqual(parseCodPayload(codPayload(id, 'cancel')), { orderId: id, action: 'cancel' })
  assert.equal(parseCodPayload('cod:not-a-uuid:confirm'), null)
  assert.equal(parseCodPayload(42), null)
})

test('scoreOrderRisk', () => {
  const base = { blocklisted: false, priorCancelled: 0, priorNoAnswer: 0, priorConfirmed: 0, ordersLast24h: 1, phoneValid: true, total: 100, avgTotal: 100 }
  assert.deepEqual(scoreOrderRisk(base), { score: 0, level: 'low', reasons: [] })
  assert.equal(scoreOrderRisk({ ...base, blocklisted: true }).level, 'high')
  const r = scoreOrderRisk({ ...base, priorCancelled: 2, priorNoAnswer: 1 })
  assert.equal(r.level, 'high')
  assert.deepEqual(r.reasons, ['prior_cancels', 'prior_no_answer'])
  assert.equal(scoreOrderRisk({ ...base, priorNoAnswer: 2 }).level, 'medium')
  assert.ok(scoreOrderRisk({ ...base, priorConfirmed: 3 }).reasons.includes('trusted_customer'))
  assert.ok(scoreOrderRisk({ ...base, total: 1000 }).reasons.includes('unusual_total'))
})

test('codKpis', () => {
  const k = codKpis([
    { status: 'confirmed', total: 100, sent_at: 'x' },
    { status: 'rescheduled', total: 50, sent_at: 'x' },
    { status: 'cancelled', total: 80, sent_at: 'x' },
    { status: 'no_answer', total: 20, sent_at: 'x' },
    { status: 'awaiting_reply', total: 10, sent_at: 'x' },
    { status: 'flagged', total: 10, sent_at: null },
  ], 7.5)
  assert.equal(k.orders, 6)
  assert.equal(k.sent, 5)
  assert.equal(k.confirmed, 2)
  assert.equal(k.confirmationRate, 50)
  assert.equal(k.moneySaved, 15)
  assert.equal(k.confirmedValue, 150)
  assert.equal(k.cancelledValue, 100)
  assert.equal(codKpis([], 5).confirmationRate, null)
})

test('codKpis: different currencies are listed, never added', () => {
  const k = codKpis([
    { status: 'confirmed', total: '100.10', currency: 'EGP' },
    { status: 'confirmed', total: 0.2, currency: null }, // stored before the account had a currency
    { status: 'rescheduled', total: 900, currency: 'SAR' },
    { status: 'cancelled', total: 40, currency: 'USD' },
  ], 0, 'EGP')
  assert.deepEqual(k.confirmedTotals, [{ currency: 'EGP', amount: 100.3 }, { currency: 'SAR', amount: 900 }])
  assert.deepEqual(k.cancelledTotals, [{ currency: 'USD', amount: 40 }])
  assert.deepEqual([k.confirmedValue, k.cancelledValue], [100.3, 0])
})

test('parseAmount', () => {
  assert.equal(parseAmount('1,250.50'), 1250.5)
  assert.equal(parseAmount('1.250,50'), 1250.5)
  assert.equal(parseAmount('EGP 1,250'), 1250)
  assert.equal(parseAmount('12,50'), 12.5)
  assert.equal(parseAmount('١٬٢٥٠'), 1250)
  assert.equal(parseAmount(499), 499)
  assert.equal(parseAmount('abc'), null)
  assert.equal(parseAmount(-5), null)
})

test('parseReceiptJson tolerates fences and junk', () => {
  const r = parseReceiptJson('```json\n{"is_receipt":true,"amount":"1,250.00","currency":"egp","paid_at":"2026-12-09T14:30:00","sender_name":"Ahmed Ali","reference":"TX-1042","provider":"InstaPay","confidence":0.92}\n```')
  assert.ok(r)
  assert.equal(r!.amount, 1250)
  assert.equal(r!.currency, 'EGP')
  assert.equal(r!.confidence, 0.92)
  assert.equal(parseReceiptJson('no json here'), null)
  assert.equal(parseReceiptJson('{"amount": "x", "paid_at": "not a date", "confidence": 7}')!.paid_at, null)
  assert.equal(parseReceiptJson('{"confidence": 7}')!.confidence, 1)
})

const orders = [
  { id: 'a', order_number: '1042', total: 1250, currency: 'EGP', contact_id: 'c1', customer_name: 'Ahmed Ali', created_at: '2026-12-09T10:00:00Z' },
  { id: 'b', order_number: '1043', total: 1250, currency: 'EGP', contact_id: 'c2', customer_name: 'Mona', created_at: '2026-12-09T11:00:00Z' },
  { id: 'c', order_number: '1044', total: 300, currency: 'EGP', contact_id: 'c1', customer_name: 'Ahmed Ali', created_at: '2026-12-01T10:00:00Z' },
]

test('matchReceipt prefers same customer + exact amount', () => {
  const m = matchReceipt({ amount: 1250, currency: 'EGP', paid_at: '2026-12-09T14:30:00Z', reference: null, sender_name: 'Ahmed Ali' }, orders, { contactId: 'c1', receivedAt: '2026-12-09T14:31:00Z' })
  assert.equal(m.best?.orderId, 'a')
  assert.equal(m.ambiguous, false)
  assert.ok(m.best!.reasons.includes('amount_exact'))
})

test('matchReceipt: same amount, unknown sender → ambiguous', () => {
  const m = matchReceipt({ amount: 1250, currency: 'EGP', paid_at: null, reference: null, sender_name: null }, orders, { contactId: null, receivedAt: '2026-12-09T14:31:00Z' })
  assert.equal(m.ambiguous, true)
})

test('matchReceipt: the same number in another currency is not the same amount', () => {
  const m = matchReceipt({ amount: 1250, currency: 'usd', paid_at: '2026-12-09T14:30:00Z', reference: 'Order 1042', sender_name: 'Ahmed Ali' }, orders, { contactId: 'c1', receivedAt: '2026-12-09T14:31:00Z' })
  assert.ok(m.ranked.every(c => c.reasons.includes('currency_differs') && !c.reasons.includes('amount_exact')))
  assert.equal(decideReceipt({ isReceipt: true, amount: 1250, match: m, extractionConfidence: 1, autoMarkPaid: true, autoThreshold: 0.8 }).status, 'needs_review')
  // a currency nobody could read, or the name of one, says nothing against the order
  for (const currency of [null, 'جنيه']) assert.ok(matchReceipt({ amount: 1250, currency, paid_at: null, reference: null, sender_name: null }, orders, { contactId: null, receivedAt: '2026-12-09T14:31:00Z' }).best?.reasons.includes('amount_exact'))
})

test('matchReceipt: reference with order number wins', () => {
  const m = matchReceipt({ amount: 1250, currency: 'EGP', paid_at: null, reference: 'Order #1043', sender_name: null }, orders, { contactId: null, receivedAt: '2026-12-09T14:31:00Z' })
  assert.equal(m.best?.orderId, 'b')
  assert.equal(m.ambiguous, false)
})

test('decideReceipt never auto-marks below the floor or when ambiguous', () => {
  const good = matchReceipt({ amount: 1250, currency: 'EGP', paid_at: '2026-12-09T14:30:00Z', reference: '1042', sender_name: 'Ahmed Ali' }, orders, { contactId: 'c1', receivedAt: '2026-12-09T14:31:00Z' })
  assert.equal(decideReceipt({ isReceipt: true, amount: 1250, match: good, extractionConfidence: 0.95, autoMarkPaid: true, autoThreshold: 0.9 }).status, 'auto_matched')
  assert.equal(decideReceipt({ isReceipt: true, amount: 1250, match: good, extractionConfidence: 0.95, autoMarkPaid: true, autoThreshold: 0.9, duplicate: true }).status, 'needs_review')
  // a threshold set below the floor is raised to the floor
  assert.equal(decideReceipt({ isReceipt: true, amount: 1250, match: good, extractionConfidence: AUTO_MATCH_FLOOR - 0.05, autoMarkPaid: true, autoThreshold: 0.1 }).status, 'needs_review')
  assert.equal(decideReceipt({ isReceipt: true, amount: 1250, match: good, extractionConfidence: 0.99, autoMarkPaid: false, autoThreshold: 0.9 }).status, 'needs_review')
  const amb = matchReceipt({ amount: 1250, currency: 'EGP', paid_at: null, reference: null, sender_name: null }, orders, { contactId: null, receivedAt: '2026-12-09T14:31:00Z' })
  assert.equal(decideReceipt({ isReceipt: true, amount: 1250, match: amb, extractionConfidence: 1, autoMarkPaid: true, autoThreshold: 0.8 }).status, 'needs_review')
  assert.equal(decideReceipt({ isReceipt: false, amount: null, match: amb, extractionConfidence: 1, autoMarkPaid: true, autoThreshold: 0.8 }).status, 'unreadable')
})

test('tracked link codes and tags', () => {
  const code = newLinkCode(() => 0.5)
  assert.equal(code.length, 6)
  const text = prefilledWithTag('Hi, I saw your post', 'AB3XK9')
  assert.equal(text, 'Hi, I saw your post (ref AB3XK9)')
  assert.equal(extractLinkRef(text), 'AB3XK9')
  assert.equal(extractLinkRef('مرحبا (ref ab3xk9)'), 'AB3XK9')
  assert.equal(extractLinkRef('ref AB3XK0'), null) // 0 is not in the alphabet
  assert.equal(extractLinkRef('prefer something'), null)
  assert.equal(waMeUrl('+20 100', 'a b'), 'https://wa.me/20100?text=a%20b')
})

test('parseReferral', () => {
  assert.equal(parseReferral(undefined), null)
  assert.equal(parseReferral({ headline: 'x' }), null)
  const r = parseReferral({ source_url: 'https://fb.me/1', source_id: '120200', source_type: 'ad', headline: 'Sale', image_url: 'https://x/y.jpg', ctwa_clid: 'abc' })
  assert.equal(r?.source_id, '120200')
  assert.equal(r?.media_url, 'https://x/y.jpg')
})

test('ROI maths', () => {
  const r = roiRow({ key: 'ad:1', leads: 40, conversions: 10, revenue: 5000, cost: 1000 })
  assert.equal(r.cpl, 25)
  assert.equal(r.cpa, 100)
  assert.equal(r.roas, 5)
  assert.equal(r.roi, 400)
  assert.equal(r.conversionRate, 25)
  const z = roiRow({ key: 'x', leads: 0, conversions: 0, revenue: 0, cost: 0 })
  assert.equal(z.roas, null)
  assert.equal(z.conversionRate, null)
  assert.equal(proratedCost({ amount: 300, period_start: '2026-11-01', period_end: '2026-11-30' }, '2026-11-21', '2026-12-31'), 100)
  assert.equal(proratedCost({ amount: 300, period_start: '2026-11-01', period_end: '2026-11-30' }, '2026-12-01', '2026-12-31'), 0)
})

test('renderTemplate', () => {
  assert.equal(renderTemplate('Hi {{name}}, order #{{ order }} {{missing}}', { name: 'Sara', order: 7 }), 'Hi Sara, order #7')
})
