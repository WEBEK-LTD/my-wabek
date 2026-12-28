import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { SignJWT, exportJWK, createLocalJWKSet } from 'jose'
import { verifyRtdnPush, RTDN_DEFAULT_AUDIENCE } from '../../lib/store-iap/rtdn-auth'
import { PLATFORM_KEYS, ENV_ONLY_PATTERN, describeKey, parseServiceAccountJson, platformKeyDef, providerUrls, validateKeyValue } from '../../lib/platform-keys-registry'
import { storePrices, WEB_LIST_PRICES_USD } from '../../lib/store-iap/products'

const SA = 'play@wabek-play.iam.gserviceaccount.com'
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = generateKeyPairSync('rsa', { modulusLength: 2048 })

async function keys() {
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
  return createLocalJWKSet({ keys: [jwk] })
}
async function idToken(o: { email?: string; aud?: string; iss?: string; verified?: boolean; key?: typeof privateKey; exp?: string } = {}) {
  return new SignJWT({ email: o.email ?? SA, email_verified: o.verified ?? true })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(o.iss ?? 'https://accounts.google.com').setAudience(o.aud ?? RTDN_DEFAULT_AUDIENCE)
    .setIssuedAt().setExpirationTime(o.exp ?? '1h').sign(o.key ?? privateKey)
}

test('RTDN push: Pub/Sub OIDC token for the Play service account is accepted', async () => {
  const k = await keys()
  const ok = await verifyRtdnPush({ authorization: `Bearer ${await idToken()}`, expectedEmail: SA, keys: k, sharedToken: null })
  assert.deepEqual(ok, { ok: true, method: 'oidc' })
  assert.equal((await verifyRtdnPush({ authorization: `Bearer ${await idToken({ iss: 'accounts.google.com' })}`, expectedEmail: SA.toUpperCase(), keys: k, sharedToken: null })).ok, true)
})

test('RTDN push: wrong account / audience / issuer / signature / expired / unverified email are refused', async () => {
  const k = await keys()
  const cases = [
    await idToken({ email: 'someone@evil.iam.gserviceaccount.com' }),
    await idToken({ aud: 'https://evil.example/hook' }),
    await idToken({ iss: 'https://evil.example' }),
    await idToken({ key: other.privateKey }),
    await idToken({ exp: '-1m' }),
    await idToken({ verified: false }),
  ]
  for (const jwt of cases) assert.equal((await verifyRtdnPush({ authorization: `Bearer ${jwt}`, expectedEmail: SA, keys: k, sharedToken: 's3cret' })).ok, false)
  // A bearer token is never downgraded to the ?token= check.
  assert.equal((await verifyRtdnPush({ authorization: 'Bearer junk', token: 's3cret', expectedEmail: SA, keys: k, sharedToken: 's3cret' })).ok, false)
  // No configured service account → OIDC can't be checked.
  assert.deepEqual(await verifyRtdnPush({ authorization: `Bearer ${await idToken()}`, expectedEmail: null, keys: k, sharedToken: null }), { ok: false, reason: 'no_service_account' })
})

test('RTDN push: ?token= fallback only when GOOGLE_PLAY_RTDN_TOKEN is set', async () => {
  assert.deepEqual(await verifyRtdnPush({ token: 's3cret', sharedToken: 's3cret' }), { ok: true, method: 'token' })
  assert.equal((await verifyRtdnPush({ token: 'nope', sharedToken: 's3cret' })).ok, false)
  assert.equal((await verifyRtdnPush({ token: '', sharedToken: '' })).ok, false)
  assert.equal((await verifyRtdnPush({ sharedToken: null })).ok, false)
})

const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const saJson = (o: Record<string, unknown> = {}) => JSON.stringify({ type: 'service_account', project_id: 'wabek-play', private_key_id: 'abc', private_key: pem, client_email: SA, ...o }, null, 2)

test('platform key GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: multiline JSON validated, stored compact, shown only as client_email', () => {
  const def = platformKeyDef('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON')!
  assert.equal(def.provider, 'google_play'); assert.equal(def.kind, 'secret'); assert.equal(def.format, 'service_account_json')
  assert.ok(!ENV_ONLY_PATTERN.test(def.name), 'manageable in Admin → Platform keys')
  assert.ok(ENV_ONLY_PATTERN.test('GOOGLE_PLAY_RTDN_TOKEN'))
  const v = validateKeyValue(def, saJson())
  assert.equal(v.ok, true)
  if (v.ok) {
    assert.ok(!v.value.includes('\n'), 'stored as one line')
    assert.equal(JSON.parse(v.value).private_key, pem)
    const st = describeKey(def, v.value, null)
    assert.equal(st.masked, SA)
    assert.ok(!JSON.stringify(st).includes('PRIVATE KEY'))
  }
  assert.equal(validateKeyValue(def, Buffer.from(saJson()).toString('base64')).ok, true, 'base64 accepted')
  for (const bad of ['{"a":1}', saJson({ type: 'authorized_user' }), saJson({ client_email: 'me@gmail.com' }), saJson({ private_key: 'nope' }), 'not json']) {
    assert.deepEqual(validateKeyValue(def, bad), { ok: false, error: 'invalid_service_account' })
  }
  assert.deepEqual(validateKeyValue(def, '••••x'), { ok: false, error: 'masked' })
  assert.equal(parseServiceAccountJson(saJson())?.project_id, 'wabek-play')
  assert.deepEqual(providerUrls('google_play', 'https://waabek.com/'), [{ id: 'rtdnEndpoint', value: RTDN_DEFAULT_AUDIENCE }])
  assert.equal(PLATFORM_KEYS.filter(k => k.provider === 'google_play').length, 1)
})

test('store prices come from one table (website list price + 30%)', () => {
  assert.deepEqual(storePrices().map(p => `${p.plan}.${p.cycle}=${p.usd.toFixed(2)}`), [
    'starter.monthly=37.99', 'starter.yearly=358.99', 'pro.monthly=102.99', 'pro.yearly=985.99', 'business.monthly=258.99',
  ])
  assert.deepEqual(storePrices('android').map(p => `${p.plan}.${p.cycle}`), ['starter.monthly', 'starter.yearly', 'pro.monthly', 'business.monthly'])
  assert.equal(WEB_LIST_PRICES_USD.business.yearly, 1908)
})
