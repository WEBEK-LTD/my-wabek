import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { paymobHmac, PAYMOB_HMAC_FIELDS, fawryChargeSignature, fawryNotificationSignature, iyzicoAuthHeader, verifyHs256Jwt, twoDp, safeEqualHex } from '../payments/signatures'

test('paymob HMAC concatenates the documented fields in order, empty for missing', () => {
  const obj = {
    amount_cents: 10000, created_at: '2026-12-10T10:00:00', currency: 'EGP', error_occured: false, has_parent_transaction: false,
    id: 42, integration_id: 7, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true,
    is_voided: false, order: { id: 99 }, owner: 5, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true,
  }
  const concat = '100002026-12-10T10:00:00EGPfalsefalse427truefalsefalsefalsetruefalse995false2346MasterCardcardtrue'
  assert.equal(PAYMOB_HMAC_FIELDS.length, 20)
  assert.equal(paymobHmac(obj, 'secret'), createHmac('sha512', 'secret').update(concat).digest('hex'))
  assert.equal(safeEqualHex(paymobHmac(obj, 'secret'), paymobHmac({ ...obj, amount_cents: 1 }, 'secret')), false)
})

test('fawry signatures use two-decimal amounts', () => {
  assert.equal(twoDp(150), '150.00')
  const sig = fawryChargeSignature({ merchantCode: 'MC', merchantRefNum: 'R1', customerProfileId: '1001', paymentMethod: 'PAYATFAWRY', amount: 150, secureKey: 'K' })
  assert.equal(sig, createHash('sha256').update('MCR11001PAYATFAWRY150.00K').digest('hex'))
  const n = { fawryRefNumber: '123', merchantRefNumber: 'R1', paymentAmount: 150, orderAmount: 150, orderStatus: 'PAID', paymentMethod: 'PAYATFAWRY', paymentRefrenceNumber: '' }
  assert.equal(fawryNotificationSignature(n, 'K'), createHash('sha256').update('123R1150.00150.00PAIDPAYATFAWRYK').digest('hex'))
})

test('iyzico IYZWSv2 header', () => {
  const h = iyzicoAuthHeader('api', 'sec', '/payment/x', '{"a":1}', 'rnd')
  assert.match(h, /^IYZWSv2 /)
  const decoded = Buffer.from(h.slice(8), 'base64').toString('utf8')
  const sig = createHmac('sha256', 'sec').update('rnd/payment/x{"a":1}').digest('hex')
  assert.equal(decoded, `apiKey:api&randomKey:rnd&signature:${sig}`)
})

test('HS256 JWT verification (Tamara notifications)', () => {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
  const make = (payload, secret, alg = 'HS256') => {
    const h = b64({ alg, typ: 'JWT' }); const p = b64(payload)
    return `${h}.${p}.${createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`
  }
  assert.deepEqual(verifyHs256Jwt(make({ iss: 'Tamara' }, 's3cret'), 's3cret'), { iss: 'Tamara' })
  assert.equal(verifyHs256Jwt(make({ iss: 'Tamara' }, 'other'), 's3cret'), null)
  assert.equal(verifyHs256Jwt(make({ exp: 1 }, 's3cret'), 's3cret'), null)
  assert.equal(verifyHs256Jwt(make({}, 's3cret', 'none'), 's3cret'), null)
})
