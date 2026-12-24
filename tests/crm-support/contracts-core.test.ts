import test from 'node:test'
import assert from 'node:assert/strict'
import {
  OTP_MAX_ATTEMPTS, checkOtp, contractDate, effectiveStatus, normalizePhone, otpStillValid, parseSignaturePng, SEND_TEXT,
} from '@/lib/crm-support/contracts-core'

const now = new Date('2026-12-10T12:00:00Z')

test('phone normalisation', () => {
  assert.equal(normalizePhone('+966 50 123 4567'), '966501234567')
  assert.equal(normalizePhone('00905321112233'), '905321112233')
  assert.equal(normalizePhone('+٩٦٦ ۵۰ ١٢٣ ٤٥٦٧'), '966501234567')
  assert.equal(normalizePhone('0501234567'), null) // no country code
  assert.equal(normalizePhone('123'), null)
  assert.equal(normalizePhone(undefined), null)
  assert.equal(normalizePhone('123456789012345@lid'), null) // a hidden WhatsApp number
})

test('the date of a contract is the day where the account is', () => {
  const late = new Date('2026-12-10T22:30:00Z')
  assert.equal(contractDate('en', 'Africa/Cairo', late), '11 December 2026')
  assert.equal(contractDate('en', 'America/New_York', late), '10 December 2026')
  assert.equal(contractDate('en', 'not/a-zone', late), '10 December 2026')
  assert.equal(contractDate('en', null, late), '10 December 2026')
  assert.match(contractDate('ar', 'Africa/Cairo', late), /^11 .+ 2026$/)
})

test('a sent link past its expiry reads as expired', () => {
  assert.equal(effectiveStatus({ status: 'sent', expires_at: '2026-12-09T00:00:00Z' }, now), 'expired')
  assert.equal(effectiveStatus({ status: 'viewed', expires_at: '2026-12-11T00:00:00Z' }, now), 'viewed')
  assert.equal(effectiveStatus({ status: 'signed', expires_at: '2026-12-09T00:00:00Z' }, now), 'signed')
})

test('one-time code checks: missing, expired, attempts, wrong, ok', () => {
  const live = { otp_hash: 'h', otp_expires_at: '2026-12-10T12:05:00Z', otp_attempts: 0 }
  assert.equal(checkOtp({ ...live, otp_hash: null }, true, now), 'no_code')
  assert.equal(checkOtp({ ...live, otp_expires_at: '2026-12-10T11:59:00Z' }, true, now), 'expired')
  assert.equal(checkOtp({ ...live, otp_attempts: OTP_MAX_ATTEMPTS }, true, now), 'too_many')
  assert.equal(checkOtp(live, false, now), 'wrong')
  assert.equal(checkOtp(live, true, now), 'ok')
})

test('a verified code allows signing for 30 minutes', () => {
  assert.equal(otpStillValid('2026-12-10T11:45:00Z', now), true)
  assert.equal(otpStillValid('2026-12-10T11:00:00Z', now), false)
  assert.equal(otpStillValid(null, now), false)
})

test('signature PNG validation', () => {
  const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(80)]).toString('base64')
  assert.ok(parseSignaturePng(png))
  assert.equal(parseSignaturePng('data:image/jpeg;base64,AAAA'), null)
  assert.equal(parseSignaturePng('data:image/png;base64,' + Buffer.from('not a png at all, just some text padding to be long enough....').toString('base64')), null)
})

test('send text contains the link in every language', () => {
  for (const l of ['en', 'ar', 'fr', 'tr'] as const) {
    const s = SEND_TEXT[l]({ business: 'Acme', title: 'T', link: 'https://x/sign/abc', days: 14 })
    assert.match(s, /https:\/\/x\/sign\/abc/)
  }
})
