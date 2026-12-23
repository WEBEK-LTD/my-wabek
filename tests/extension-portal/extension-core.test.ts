import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chatPhone, deviceLabel, extensionTokenFrom, newExtensionToken, newPairingCode, normalizePairingCode, PAIRING_ALPHABET, sessionState, underDeviceLimit,
} from '@/lib/extension/core'

test('pairing codes use the unambiguous alphabet', () => {
  for (let i = 0; i < 200; i++) {
    const c = newPairingCode()
    assert.match(c, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
    for (const ch of c.replace('-', '')) assert.ok(PAIRING_ALPHABET.includes(ch), ch)
  }
})

test('typed codes are normalised', () => {
  assert.equal(normalizePairingCode(' k7qx 4mzp '), 'K7QX-4MZP')
  assert.equal(normalizePairingCode('K7QX-4MZP'), 'K7QX-4MZP')
  assert.equal(normalizePairingCode('K7QX-4MZ'), null)
  assert.equal(normalizePairingCode('K0QX-4MZP'), null) // 0 is never issued
  assert.equal(normalizePairingCode(null), null)
})

test('only wbx_ bearer tokens are accepted (dashboard JWTs are not)', () => {
  const t = newExtensionToken()
  assert.equal(extensionTokenFrom(`Bearer ${t}`), t)
  assert.equal(extensionTokenFrom('Bearer eyJhbGciOiJIUzI1NiJ9.e30.x'), null)
  assert.equal(extensionTokenFrom(t), null)
  assert.equal(extensionTokenFrom(undefined), null)
})

test('session state', () => {
  const now = Date.parse('2026-12-11T10:00:00Z')
  const s = { user_id: 'o', actor_user_id: 'a', expires_at: new Date(now + 1000).toISOString(), revoked_at: null, token_version: 2 }
  assert.equal(sessionState(s, 2, now), 'ok')
  assert.equal(sessionState(s, 3, now), 'logged_out')
  assert.equal(sessionState({ ...s, revoked_at: 'x' }, 2, now), 'revoked')
  assert.equal(sessionState(s, 2, now + 5000), 'expired')
})

test('device limit', () => {
  assert.equal(underDeviceLimit(-1, 999), true)
  assert.equal(underDeviceLimit(0, 0), false)
  assert.equal(underDeviceLimit(5, 4), true)
  assert.equal(underDeviceLimit(5, 5), false)
})

test('device labels and chat phones', () => {
  assert.equal(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'), 'Chrome 131 · Windows')
  assert.equal(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0 Safari/537.36 Edg/130.0'), 'Edge 130 · macOS')
  assert.equal(chatPhone('+966 50 123 4567'), '966501234567')
  assert.equal(chatPhone('Ahmed'), null)
  assert.equal(chatPhone('00966501234567'), '966501234567')
  assert.equal(chatPhone('0501234567'), null) // no country code
})
