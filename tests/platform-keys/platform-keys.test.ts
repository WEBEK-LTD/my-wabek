// Platform keys: precedence (dashboard → env → missing), masking, validation,
// encryption round-trip and the registry's coverage of the integration apps.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  PLATFORM_KEYS, PLATFORM_PROVIDERS, ENV_ONLY_PATTERN, aadFor, describeKey, isPlatformKeyName, maskKeyValue, nameFromSettingKey,
  platformKeyDef, providerUrls, resolveKey, settingKeyFor, validateKeyValue, TESTABLE,
} from '@/lib/platform-keys-registry'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { isReservedSettingKey, redactSecrets } from '@/lib/settings'
import { PROVIDERS } from '@/lib/integrations/registry'
import { __setPlatformKeyLoader, platformKey, platformKeys, platformKeySource, CACHE_TTL_MS } from '@/lib/platform-keys'

test('resolveKey: dashboard value wins over env, env over missing', () => {
  assert.deepEqual(resolveKey('dash', 'env'), { value: 'dash', source: 'dashboard' })
  assert.deepEqual(resolveKey('', 'env'), { value: 'env', source: 'env' })
  assert.deepEqual(resolveKey(null, '  env  '), { value: 'env', source: 'env' })
  assert.deepEqual(resolveKey('   ', undefined), { value: '', source: 'missing' })
  assert.deepEqual(resolveKey(undefined, ''), { value: '', source: 'missing' })
})

test('maskKeyValue never returns the plain value', () => {
  assert.equal(maskKeyValue(''), '')
  assert.equal(maskKeyValue('short'), '••••')
  assert.equal(maskKeyValue('12345678'), '••••')
  assert.equal(maskKeyValue('sk-abcdefghijklmnop1234'), '••••1234')
  for (const v of ['123456789012345', 'sk-ant-secret-value-xyz', 'a'.repeat(200)]) {
    const m = maskKeyValue(v)
    assert.ok(!m.includes(v.slice(0, -4)), 'mask leaks more than the last 4 characters')
    assert.ok(m.startsWith('••••'))
  }
})

test('describeKey reports source, stored, envSet and only a mask', () => {
  const def = platformKeyDef('META_APP_SECRET')!
  const s = describeKey(def, 'dashboard-secret-0001', 'env-secret-0002')
  assert.equal(s.source, 'dashboard')
  assert.equal(s.stored, true)
  assert.equal(s.envSet, true)
  assert.equal(s.masked, '••••0001')
  assert.ok(!JSON.stringify(s).includes('dashboard-secret'))
  assert.ok(!JSON.stringify(s).includes('env-secret'))
  const e = describeKey(def, null, 'env-secret-0002')
  assert.equal(e.source, 'env'); assert.equal(e.stored, false); assert.equal(e.masked, '••••0002')
  const m = describeKey(def, '', '')
  assert.equal(m.source, 'missing'); assert.equal(m.masked, '')
})

test('validateKeyValue', () => {
  const secret = platformKeyDef('OPENAI_API_KEY')!
  assert.deepEqual(validateKeyValue(secret, '  sk-1  '), { ok: true, value: 'sk-1' })
  assert.deepEqual(validateKeyValue(secret, ''), { ok: false, error: 'empty' })
  assert.deepEqual(validateKeyValue(secret, 42), { ok: false, error: 'empty' })
  assert.deepEqual(validateKeyValue(secret, '••••1234'), { ok: false, error: 'masked' })
  assert.deepEqual(validateKeyValue(secret, 'a b'), { ok: false, error: 'invalid_chars' })
  assert.deepEqual(validateKeyValue(secret, 'a\nb'), { ok: false, error: 'invalid_chars' })
  assert.deepEqual(validateKeyValue(secret, 'x'.repeat(5000)), { ok: false, error: 'too_long' })
  const url = platformKeyDef('VOICE_SERVICE_URL')!
  assert.deepEqual(validateKeyValue(url, 'https://voice.example.com/'), { ok: true, value: 'https://voice.example.com' })
  assert.deepEqual(validateKeyValue(url, 'voice.example.com'), { ok: false, error: 'invalid_url' })
  assert.deepEqual(validateKeyValue(url, 'ftp://x.example'), { ok: false, error: 'invalid_url' })
  const appId = platformKeyDef('META_APP_ID')!
  assert.deepEqual(validateKeyValue(appId, '1234567890'), { ok: true, value: '1234567890' })
  assert.deepEqual(validateKeyValue(appId, '12ab'), { ok: false, error: 'invalid_id' })
})

test('registry: unique names, known providers, no core infra secrets', () => {
  const names = PLATFORM_KEYS.map(k => k.name)
  assert.equal(new Set(names).size, names.length)
  for (const k of PLATFORM_KEYS) {
    assert.ok(PLATFORM_PROVIDERS.includes(k.provider), k.name)
    assert.ok(!ENV_ONLY_PATTERN.test(k.name), `${k.name} must stay env-only`)
  }
  for (const core of ['SUPABASE_SERVICE_ROLE_KEY', 'JWT_SECRET', 'RESELLER_SECRETS_KEY', 'CRON_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'APNS_KEY', 'FCM_SERVICE_ACCOUNT', 'NETLIFY_API_TOKEN', 'SMTP_PASS', 'NEXT_PUBLIC_APP_URL']) {
    assert.equal(isPlatformKeyName(core), false, core)
    assert.ok(ENV_ONLY_PATTERN.test(core), core)
  }
  for (const p of TESTABLE) assert.ok(PLATFORM_PROVIDERS.includes(p))
})

test('registry covers every OAuth app of the integrations registry', () => {
  for (const p of PROVIDERS) for (const n of p.oauthEnv || []) assert.ok(isPlatformKeyName(n), `${p.id}: ${n} missing from platform keys`)
})

test('storage naming is reserved from the generic settings endpoint', () => {
  assert.equal(settingKeyFor('META_APP_ID'), 'platform_key:META_APP_ID')
  assert.equal(nameFromSettingKey('platform_key:META_APP_ID'), 'META_APP_ID')
  assert.equal(nameFromSettingKey('ai_provider'), null)
  assert.ok(isReservedSettingKey(settingKeyFor('OPENAI_API_KEY')))
  assert.ok(!isReservedSettingKey('ai_provider'))
  // the generic redaction also masks a secret-named value
  assert.equal((redactSecrets({ OPENAI_API_KEY: 'sk-abcdefghijkl' }) as Record<string, unknown>).OPENAI_API_KEY, '••••ijkl')
})

test('encryption round-trip is bound to the key name', () => {
  const key = randomBytes(32)
  const sealed = encryptSecret('top-secret', aadFor('META_APP_SECRET'), key)
  assert.ok(sealed.startsWith('enc:v1:'))
  assert.ok(!sealed.includes('top-secret'))
  assert.equal(decryptSecret(sealed, aadFor('META_APP_SECRET'), key), 'top-secret')
  assert.equal(decryptSecret(sealed, aadFor('OPENAI_API_KEY'), key), null, 'ciphertext moved to another key must not decrypt')
  assert.equal(decryptSecret(sealed, aadFor('META_APP_SECRET'), randomBytes(32)), null)
})

test('providerUrls are built from the app URL', () => {
  const meta = providerUrls('meta', 'https://app.example.com/')
  assert.ok(meta.some(u => u.value === 'https://app.example.com/api/whatsapp/webhook'))
  assert.ok(meta.some(u => u.value === 'https://app.example.com/api/channels/webhooks/meta'))
  assert.ok(meta.some(u => u.value === 'https://app.example.com/api/whatsapp/meta-oauth-callback'))
  assert.ok(meta.some(u => u.id === 'appDomain' && u.value === 'app.example.com'))
  assert.equal(providerUrls('google_business', 'https://a.io')[0].value, 'https://a.io/api/google-reviews/callback')
  assert.equal(providerUrls('google_calendar', 'https://a.io')[0].value, 'https://a.io/api/appointments/google/callback')
  assert.equal(providerUrls('google_sheets', 'https://a.io')[0].value, 'https://a.io/api/zapier/sheets/google/callback')
  assert.equal(providerUrls('commerce', 'https://a.io').length, 6)
  assert.deepEqual(providerUrls('openai', 'https://a.io'), [])
})

test('platformKey(): dashboard → env → missing, with cache and DB-failure fallback', async () => {
  const saved = { ...process.env }
  try {
    process.env.OPENAI_API_KEY = 'env-openai'
    process.env.ANTHROPIC_API_KEY = 'env-anthropic'
    delete process.env.DEEPSEEK_API_KEY
    process.env.NOT_A_PLATFORM_KEY = 'plain-env'
    let calls = 0
    __setPlatformKeyLoader(async () => { calls++; return { OPENAI_API_KEY: 'dash-openai', NOT_A_PLATFORM_KEY: 'ignored' } })
    assert.equal(await platformKey('OPENAI_API_KEY'), 'dash-openai')
    assert.equal(await platformKeySource('OPENAI_API_KEY'), 'dashboard')
    assert.equal(await platformKey('ANTHROPIC_API_KEY'), 'env-anthropic')
    assert.equal(await platformKeySource('ANTHROPIC_API_KEY'), 'env')
    assert.equal(await platformKey('DEEPSEEK_API_KEY'), '')
    assert.equal(await platformKeySource('DEEPSEEK_API_KEY'), 'missing')
    // names outside the registry never read the dashboard
    assert.equal(await platformKey('NOT_A_PLATFORM_KEY'), 'plain-env')
    const many = await platformKeys(['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY'] as const)
    assert.deepEqual(many, { OPENAI_API_KEY: 'dash-openai', ANTHROPIC_API_KEY: 'env-anthropic', DEEPSEEK_API_KEY: '' })
    assert.equal(calls, 1, `cached for ${CACHE_TTL_MS} ms`)

    // Concurrent cold reads share one load.
    calls = 0
    __setPlatformKeyLoader(async () => { calls++; await new Promise(r => setTimeout(r, 5)); return {} })
    await Promise.all([platformKey('OPENAI_API_KEY'), platformKey('ANTHROPIC_API_KEY'), platformKey('META_APP_ID')])
    assert.equal(calls, 1)

    // Database down → env vars are used.
    __setPlatformKeyLoader(async () => { throw new Error('db down') })
    const origErr = console.error; console.error = () => {}
    try {
      assert.equal(await platformKey('OPENAI_API_KEY'), 'env-openai')
      assert.equal(await platformKeySource('ANTHROPIC_API_KEY'), 'env')
    } finally { console.error = origErr }
  } finally {
    __setPlatformKeyLoader(null)
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
  }
})
