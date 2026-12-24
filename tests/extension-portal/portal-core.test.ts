import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GUARD, afterFailure, afterSend, afterSuccess, attemptsLeft, canSend, effectiveSections, emptyGuard, inkOn, lockedFor, maskPhone,
  normalizeSlug, parseSections, parseSettingsInput, phoneDigits, phoneForms, portalCookie, sessionUsable, slugError, PORTAL_TOKEN_RE,
} from '@/lib/portal/core'
import { newPortalToken } from '@/lib/portal/tokens'

const T0 = Date.parse('2026-12-11T10:00:00Z')

test('sections default to on, explicit false turns one off', () => {
  const s = parseSections({ quotes: false, junk: true })
  assert.equal(s.quotes, false)
  assert.equal(s.orders, true)
  assert.equal(Object.keys(s).includes('junk'), false)
})

test('a section needs the plan flag too', () => {
  const s = effectiveSections(parseSections(null), { allow_commerce: false, allow_quotes: true, allow_helpdesk: true })
  assert.equal(s.orders, false)
  assert.equal(s.quotes, true)
  assert.equal(s.loyalty, false) // allow_loyalty missing → off
  assert.equal(s.profile, true)  // no flag needed
  assert.equal(s.invoices, true)
})

test('slugs are normalised and validated', () => {
  assert.equal(normalizeSlug('  My Shop!! Dubai '), 'my-shop-dubai')
  assert.equal(slugError('my-shop'), null)
  assert.equal(slugError('a'), 'invalid')
  assert.equal(slugError('admin'), 'reserved')
  assert.equal(slugError('-bad'), 'invalid')
})

test('phones', () => {
  assert.equal(phoneDigits('+966 50 123 4567'), '966501234567')
  assert.equal(phoneDigits('00966501234567'), '966501234567')
  assert.deepEqual(phoneForms('966501234567'), ['966501234567', '+966501234567'])
  assert.equal(maskPhone('966501234567'), '+9665••••4567')
})

test('settings input validation', () => {
  const ok = parseSettingsInput({ slug: 'Shop One', brand_color: '#112233', logo_url: 'https://x.test/l.png', session_days: 14, custom_domain: 'https://portal.shop.com/', default_language: 'ar' })
  assert.ok(ok.ok)
  if (ok.ok) {
    assert.equal(ok.patch.slug, 'shop-one')
    assert.equal(ok.patch.custom_domain, 'portal.shop.com')
  }
  const bad = parseSettingsInput({ brand_color: 'red', logo_url: 'http://insecure.test/x.png', session_days: 500, default_language: 'de', support_email: 'nope' })
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.deepEqual(bad.errors.map(e => e.field).sort(), ['brand_color', 'default_language', 'logo_url', 'session_days', 'support_email'])
})

test('send limit: 3 codes per 15 minutes per number', () => {
  let g = emptyGuard()
  for (let i = 0; i < GUARD.maxSends; i++) {
    assert.ok(canSend(g, T0 + i * 1000).ok)
    g = afterSend(g, T0 + i * 1000, `otp${i}`)
  }
  const r = canSend(g, T0 + 5000)
  assert.equal(r.ok, false)
  if (!r.ok) { assert.equal(r.code, 'too_many_codes'); assert.ok(r.retryAfter > 800) }
  assert.ok(canSend(g, T0 + GUARD.sendWindowMs + 1).ok)
  g = afterSend(g, T0 + GUARD.sendWindowMs + 1, 'x')
  assert.equal(g.sends, 1)
})

test('5 wrong codes lock the number for 30 minutes and drop the code', () => {
  let g = afterSend(emptyGuard(), T0, 'otp1')
  for (let i = 0; i < GUARD.maxFailures - 1; i++) g = afterFailure(g, T0)
  assert.equal(attemptsLeft(g), 1)
  assert.equal(lockedFor(g, T0), 0)
  g = afterFailure(g, T0)
  assert.equal(g.otp_id, null)
  assert.equal(lockedFor(g, T0), GUARD.lockMs / 1000)
  const send = canSend(g, T0 + 1000)
  assert.equal(send.ok, false)
  if (!send.ok) assert.equal(send.code, 'locked')
  assert.equal(lockedFor(g, T0 + GUARD.lockMs + 1), 0)
  // After the lock ends, counting starts over.
  g = afterFailure(g, T0 + GUARD.lockMs + 1)
  assert.equal(g.failures, 1)
})

test('success resets the guard', () => {
  const g = afterSuccess({ ...afterSend(emptyGuard(), T0, 'a'), failures: 3 })
  assert.equal(g.failures, 0)
  assert.equal(g.otp_id, null)
})

test('sessions are bound to one account', () => {
  const s = { user_id: 'acct-a', expires_at: new Date(T0 + 1000).toISOString(), revoked_at: null }
  assert.equal(sessionUsable(s, 'acct-a', T0), true)
  assert.equal(sessionUsable(s, 'acct-b', T0), false)
  assert.equal(sessionUsable({ ...s, revoked_at: new Date(T0).toISOString() }, 'acct-a', T0), false)
  assert.equal(sessionUsable(s, 'acct-a', T0 + 2000), false)
  assert.equal(sessionUsable(null, 'acct-a', T0), false)
})

test('tokens and cookie', () => {
  const t = newPortalToken()
  assert.match(t, PORTAL_TOKEN_RE)
  const c = portalCookie('shop', t, 60, true)
  assert.match(c, /HttpOnly; Path=\/api\/public\/portal\/shop; Max-Age=60; SameSite=Lax; Secure$/)
})

test('readable ink on brand colour', () => {
  assert.equal(inkOn('#FFFFFF'), '#04282C')
  assert.equal(inkOn('#111111'), '#FFFFFF')
  // The default teal and WhatsApp green are too light for white text (2.5:1 and 2:1).
  assert.equal(inkOn('#12B5BE'), '#04282C')
  assert.equal(inkOn('#25D366'), '#04282C')
  assert.equal(inkOn('#0B8A92'), '#FFFFFF')
  assert.equal(inkOn('#2563EB'), '#FFFFFF')
})
