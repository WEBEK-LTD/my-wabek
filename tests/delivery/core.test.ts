// Run: node scripts/run-ts-tests.mjs tests/delivery
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  canMove, missingProof, newOtp, otpHash, checkOtp, OTP_MAX_ATTEMPTS, codForCommerce, codForCodOrder, cashByCurrency, cashSummary, settlementDifference,
  orderStops, etaMinutes, pickCourier, dayKey, isDateKey, navigationUrl, telUrl, whatsappUrl, signatureSvg, routeProgress,
  newLinkToken, LINK_TOKEN_RE, sha256, isLatLng, cleanPhone, COURIER_STATUSES,
} from '../../lib/delivery/core'
import { render, textFor, fmtEta, REASON_TEXT, DEFAULT_TEXTS, LANGS } from '../../lib/delivery/messaging'
import { DELIVERY_PLAN_FIELDS } from '../../lib/delivery/plan-fields'

test('status transitions', () => {
  assert.equal(canMove('assigned', 'picked_up'), true)
  assert.equal(canMove('picked_up', 'on_the_way'), true)
  assert.equal(canMove('on_the_way', 'delivered'), true)
  assert.equal(canMove('assigned', 'delivered'), false)
  assert.equal(canMove('delivered', 'failed'), false)
  assert.equal(canMove('failed', 'assigned'), true)
  assert.equal(canMove('cancelled', 'assigned'), false)
  assert.equal(canMove('assigned', 'assigned'), false)
  assert.ok(!COURIER_STATUSES.includes('cancelled'))
})

test('proof of delivery rules', () => {
  const none = { require_photo: false, require_signature: false, require_otp: false }
  assert.deepEqual(missingProof(none, {}), [])
  assert.deepEqual(missingProof({ require_photo: true, require_signature: true, require_otp: true }, {}), ['photo', 'signature', 'otp'])
  assert.deepEqual(missingProof(none, { cod_amount: 120 }), ['cash'])
  assert.deepEqual(missingProof(none, { cod_amount: 120, cash_collected: 0 }), [])
  assert.deepEqual(missingProof({ ...none, require_otp: true }, { otp_verified_at: '2026-12-11T10:00:00Z' }), [])
})

test('OTP: generation, hash, check, attempts, expiry', () => {
  for (let i = 0; i < 50; i++) assert.match(newOtp(), /^\d{4}$/)
  const job = { id: 'j1', otp_hash: otpHash('j1', '0427'), otp_sent_at: new Date().toISOString(), otp_attempts: 0 }
  assert.equal(checkOtp(job, '0427'), 'ok')
  assert.equal(checkOtp(job, ' 04-27 '), 'ok')
  assert.equal(checkOtp(job, '1111'), 'wrong')
  assert.equal(checkOtp(job, ''), 'wrong')
  assert.equal(checkOtp({ ...job, id: 'j2' }, '0427'), 'wrong', 'hash is bound to the job')
  assert.equal(checkOtp({ ...job, otp_attempts: OTP_MAX_ATTEMPTS }, '0427'), 'locked')
  assert.equal(checkOtp({ ...job, otp_sent_at: new Date(Date.now() - 25 * 3600_000).toISOString() }, '0427'), 'expired')
  assert.equal(checkOtp({ id: 'x' }, '1'), 'not_sent')
})

test('link tokens are long, URL-safe and hashed', () => {
  const t = newLinkToken()
  assert.match(t, LINK_TOKEN_RE)
  assert.notEqual(t, newLinkToken())
  assert.equal(sha256(t).length, 64)
})

test('cash to collect', () => {
  assert.equal(codForCommerce({ total: 250, amount_paid: 50, payment_status: 'partially_paid' }), 200)
  assert.equal(codForCommerce({ total: 250, amount_paid: 250, payment_status: 'paid' }), 0)
  assert.equal(codForCommerce({ total: '99.5', amount_paid: 0, payment_status: 'unpaid' }), 99.5)
  assert.equal(codForCodOrder({ total: 300, payment_status: 'unpaid' }), 300)
  assert.equal(codForCodOrder({ total: 300, payment_status: 'paid' }), 0)
})

test('cash summary and settlement difference', () => {
  const s = cashSummary([
    { status: 'delivered', cod_amount: 100, cash_collected: 100, currency: 'EGP' },
    { status: 'delivered', cod_amount: 50, cash_collected: 40 },
    { status: 'delivered', cod_amount: 30, cash_collected: 30, settlement_id: 's1' },
    { status: 'failed', cod_amount: 70 },
    { status: 'assigned', cod_amount: 20 },
  ])
  assert.equal(s.jobs, 5); assert.equal(s.delivered, 3); assert.equal(s.failed, 1)
  assert.equal(s.due, 180); assert.equal(s.collected, 170); assert.equal(s.short, 10); assert.equal(s.unsettled, 140)
  assert.equal(s.currency, 'EGP')
  assert.equal(settlementDifference(140, 130), -10)
  // Two currencies are two amounts, never one.
  const mixed = [{ status: 'delivered', cod_amount: 100, cash_collected: 100, currency: 'SAR' }, { status: 'delivered', cod_amount: 50, cash_collected: 45, currency: 'USD' }, { status: 'delivered', cod_amount: 0, currency: 'EUR' }]
  assert.deepEqual([cashSummary(mixed).due, cashSummary(mixed).currency], [100, 'SAR'])
  assert.deepEqual(cashByCurrency(mixed).map(c => [c.currency, c.due, c.collected, c.short]), [['SAR', 100, 100, 0], ['USD', 50, 45, 5]])
  assert.equal(settlementDifference(0.1 + 0.2, 0.3), 0)
})

test('route order: nearest neighbour, unlocated stops last', () => {
  const store = { lat: 30.0444, lng: 31.2357 }
  const stops = [
    { id: 'far', lat: 30.2, lng: 31.5 },
    { id: 'none', lat: null, lng: null },
    { id: 'near', lat: 30.05, lng: 31.24 },
    { id: 'mid', lat: 30.1, lng: 31.3 },
  ]
  assert.deepEqual(orderStops(stops, store).map(s => s.id), ['near', 'mid', 'far', 'none'])
  assert.deepEqual(orderStops([{ id: 'a' }, { id: 'b' }]).map(s => s.id), ['a', 'b'])
})

test('ETA', () => {
  assert.equal(etaMinutes({ stopsBefore: 0, perStop: 20, speedKmh: 25 }), 20)
  assert.equal(etaMinutes({ stopsBefore: 2, perStop: 15, speedKmh: 25 }), 45)
  const m = etaMinutes({ from: { lat: 30.0444, lng: 31.2357 }, to: { lat: 30.0131, lng: 31.2089 }, stopsBefore: 0, perStop: 20, speedKmh: 30 })
  assert.ok(m >= 9 && m <= 13, String(m)) // ~4.3 km × 1.3 at 30 km/h
})

test('auto-assign by zone: least loaded courier serving the zone', () => {
  const couriers = [
    { id: 'a', name: 'Ali', is_active: true, zone_ids: ['z1'] },
    { id: 'b', name: 'Badr', is_active: true, zone_ids: ['z1', 'z2'] },
    { id: 'c', name: 'Cem', is_active: false, zone_ids: ['z2'] },
  ]
  assert.equal(pickCourier(couriers, 'z1', { a: 3, b: 1 })?.id, 'b')
  assert.equal(pickCourier(couriers, 'z1', {})?.id, 'a', 'tie → name')
  assert.equal(pickCourier(couriers, 'z2', {})?.id, 'b', 'inactive skipped')
  assert.equal(pickCourier(couriers, 'z9', {}), null)
  assert.equal(pickCourier(couriers, null, {}), null)
})

test('dates', () => {
  assert.equal(dayKey(Date.UTC(2026, 11, 14, 22, 30), 'Africa/Cairo'), '2026-12-15')
  assert.equal(dayKey(Date.UTC(2026, 11, 14, 22, 30), 'Not/AZone'), '2026-12-14')
  assert.equal(isDateKey('2026-12-11'), true)
  assert.equal(isDateKey('2026-13-40'), false)
  assert.equal(isDateKey('11/12/2026'), false)
})

test('links', () => {
  assert.equal(navigationUrl({ lat: 30.1, lng: 31.2 }), 'https://www.google.com/maps/dir/?api=1&destination=30.1,31.2&travelmode=driving')
  assert.match(navigationUrl({ address_text: '12 Tahrir St', city: 'Cairo' }) || '', /destination=12%20Tahrir%20St%2C%20Cairo/)
  assert.equal(navigationUrl({}), null)
  assert.equal(telUrl('+20 100 123 4567'), 'tel:+201001234567')
  assert.equal(whatsappUrl('201001234567', 'hi'), 'https://wa.me/201001234567?text=hi')
  assert.equal(cleanPhone('12'), null)
  assert.equal(isLatLng(0, 0), false)
})

test('signature is rendered from points only', () => {
  assert.equal(signatureSvg('<script>'), null)
  assert.equal(signatureSvg([[[0.1, 0.1], [0.2, 0.2]]]), null, 'too short')
  const svg = signatureSvg([[[0.1, 0.5], [0.2, 0.4], [0.3, 0.6], [0.4, 0.5]], [[0.5, 0.5], [0.6, 0.4], [0.7, 0.6], ['x', 1]]])
  assert.ok(svg && svg.startsWith('<svg') && svg.includes('M60.0 120.0'))
  assert.ok(!svg!.includes('x'.repeat(2)) && !/<script|on\w+=/i.test(svg!))
})

test('route progress', () => {
  assert.deepEqual(routeProgress([{ status: 'delivered' }, { status: 'failed' }, { status: 'assigned' }, { status: 'cancelled' }]), { total: 3, done: 2, left: 1, pct: 67 })
  assert.deepEqual(routeProgress([]), { total: 0, done: 0, left: 0, pct: 0 })
})

test('customer texts in every language', () => {
  for (const key of Object.keys(DEFAULT_TEXTS) as (keyof typeof DEFAULT_TEXTS)[]) for (const l of LANGS) assert.ok(DEFAULT_TEXTS[key][l], `${key}.${l}`)
  for (const r of Object.keys(REASON_TEXT) as (keyof typeof REASON_TEXT)[]) for (const l of LANGS) assert.ok(REASON_TEXT[r][l])
  const t = render('on_the_way', 'en', { name: 'Sara', number: '1042', courier: 'Omar', eta: '14:30', link: 'https://x/t/d/abc' })
  assert.equal(t, 'Hi Sara, your order #1042 is on the way with Omar. Estimated arrival: 14:30. Follow it live: https://x/t/d/abc')
  assert.equal(textFor('otp', 'ar', { otp: { ar: 'رمزك {code}' } }), 'رمزك {code}')
  assert.equal(textFor('otp', 'fr', { otp: { ar: 'x' } }), DEFAULT_TEXTS.otp.fr)
  assert.equal(fmtEta(Date.UTC(2026, 11, 11, 12, 5), 'en', 'Africa/Cairo'), '14:05')
})

test('plan fields', () => {
  assert.deepEqual([...DELIVERY_PLAN_FIELDS], ['allow_delivery', 'max_couriers'])
})
