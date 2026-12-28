import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// scripts/play-billing-setup.mjs (the "Google Play billing — setup" workflow) against fake Google APIs.
const root = new URL('../../', import.meta.url).pathname
const mock = join(root, 'tests/billing-stores/fixtures/play-api-mock.mjs')
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const KEY = JSON.stringify({ type: 'service_account', project_id: 'wabek-play', client_email: 'play@wabek-play.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) })

function run(env: Record<string, string>) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', mock, 'scripts/play-billing-setup.mjs'], {
    cwd: root, encoding: 'utf8', timeout: 60_000,
    env: { PATH: process.env.PATH || '', PLAY_SERVICE_ACCOUNT_JSON: KEY, PUBSUB_ENABLE_WAIT_MS: '0', ...env } as unknown as NodeJS.ProcessEnv,
  })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}
const count = (out: string, word: string) => out.split('\n').filter(l => l.startsWith(`  ${word}`)).length

test('dry run changes nothing; apply creates everything; a second apply is all "unchanged"', () => {
  const state = join(mkdtempSync(join(tmpdir(), 'play-')), 'state.json')
  const dry = run({ DRY_RUN: 'true', MOCK_STATE: state })
  assert.equal(dry.code, 0, dry.out)
  assert.equal(count(dry.out, 'would create'), 3 + 5 + 2 + 0, dry.out) // 3 subscriptions, 5 offers, topic + push subscription
  assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')).subs, {}, 'dry run wrote nothing')
  assert.ok(!dry.out.includes('PRIVATE KEY'), 'the secret is never printed')

  const apply = run({ DRY_RUN: 'false', MOCK_STATE: state })
  assert.equal(apply.code, 0, apply.out)
  const s = JSON.parse(readFileSync(state, 'utf8'))
  assert.deepEqual(Object.keys(s.subs).sort(), ['wabek_business', 'wabek_pro', 'wabek_starter'])
  assert.deepEqual(s.subs.wabek_business.basePlans.map((b: { basePlanId: string }) => b.basePlanId), ['monthly'])
  const us = s.subs.wabek_pro.basePlans.find((b: { basePlanId: string }) => b.basePlanId === 'yearly').regionalConfigs.find((c: { regionCode: string }) => c.regionCode === 'US').price
  assert.deepEqual(us, { currencyCode: 'USD', units: '985', nanos: 990000000 })
  assert.ok(Object.values(s.offers as Record<string, { state: string; targeting: unknown }>).every(o => o.state === 'ACTIVE'))
  assert.equal(Object.keys(s.offers).length, 5)
  assert.equal(s.sub.pushConfig.oidcToken.serviceAccountEmail, 'play@wabek-play.iam.gserviceaccount.com')
  assert.equal(s.sub.pushConfig.oidcToken.audience, 'https://waabek.com/api/billing/google-notifications')
  assert.ok(s.policy.bindings.some((b: { role: string; members: string[] }) => b.role === 'roles/pubsub.publisher' && b.members.includes('serviceAccount:google-play-developer-notifications@system.gserviceaccount.com')))

  const again = run({ DRY_RUN: 'false', MOCK_STATE: state })
  assert.equal(again.code, 0)
  assert.equal(count(again.out, 'unchanged'), 17, again.out)
  assert.match(again.out, /projects\/wabek-play\/topics\/play-rtdn/)
})

test("a converted price above a country's maximum goes down to that maximum, nothing else changes", () => {
  const state = join(mkdtempSync(join(tmpdir(), 'play-')), 'state.json')
  const r = run({ DRY_RUN: 'false', MOCK_STATE: state, MOCK_EGP: '3799', MOCK_MAX_EGP: '3700' })
  assert.equal(r.code, 0, r.out)
  assert.equal(count(r.out, 'capped'), 5, r.out)
  assert.match(r.out, /wabek_pro\/yearly\/EG — EGP 3799\.99 → EGP 3699\.99/)
  const s = JSON.parse(readFileSync(state, 'utf8'))
  const yearly = s.subs.wabek_pro.basePlans.find((b: { basePlanId: string }) => b.basePlanId === 'yearly').regionalConfigs as { regionCode: string; price: unknown }[]
  assert.deepEqual(yearly.find(c => c.regionCode === 'EG')!.price, { currencyCode: 'EGP', units: '3699', nanos: 990000000 })
  assert.deepEqual(yearly.find(c => c.regionCode === 'US')!.price, { currencyCode: 'USD', units: '985', nanos: 990000000 })
})

test('a much lower maximum: the new yearly plan is left out and reported, the rest is created; a second run may cut more', () => {
  const state = join(mkdtempSync(join(tmpdir(), 'play-')), 'state.json')
  const env = { DRY_RUN: 'false', MOCK_STATE: state, MOCK_EGP: '1099', MOCK_MAX_EGP: '940', MOCK_ONLY: 'yearly', MOCK_SYMBOL: '€' }
  const r = run(env)
  assert.equal(r.code, 1, r.out)
  assert.equal(count(r.out, 'NOT CREATED'), 2, r.out)
  const plans = () => Object.fromEntries(Object.entries(JSON.parse(readFileSync(state, 'utf8')).subs as Record<string, { basePlans: { basePlanId: string; state: string }[] }>).map(([k, v]) => [k, v.basePlans.map(b => `${b.basePlanId}:${b.state}`).sort().join()]))
  assert.deepEqual(plans(), { wabek_starter: 'monthly:ACTIVE', wabek_pro: 'monthly:ACTIVE', wabek_business: 'monthly:ACTIVE' })
  assert.equal(Object.keys(JSON.parse(readFileSync(state, 'utf8')).offers).length, 3)

  const again = run({ ...env, MAX_PRICE_CUT: '20' })
  assert.equal(again.code, 0, again.out)
  assert.match(again.out, /wabek_pro\/yearly\/EG — EGP 1099\.99 → EGP 939\.99 \(-14\.5%/)
  assert.deepEqual(plans(), { wabek_starter: 'monthly:ACTIVE,yearly:ACTIVE', wabek_pro: 'monthly:ACTIVE,yearly:ACTIVE', wabek_business: 'monthly:ACTIVE' })
  assert.equal(Object.keys(JSON.parse(readFileSync(state, 'utf8')).offers).length, 5)
})

test('no BILLING permission yet → fails with the "release 1.2.0 to internal testing first" message', () => {
  const r = run({ DRY_RUN: 'true', MOCK_NOBILLING: '1' })
  assert.equal(r.code, 1)
  assert.match(r.out, /release a build that includes billing \(app 1\.2\.0/)
})

test('Google Cloud refuses Pub/Sub → manual steps printed, run still succeeds', () => {
  const r = run({ DRY_RUN: 'false', MOCK_PUBSUB_403: '1' })
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /### Manual steps/)
  assert.match(r.out, /Pub\/Sub Publisher/)
})

test('missing secret → clear failure', () => {
  const r = run({ PLAY_SERVICE_ACCOUNT_JSON: '', DRY_RUN: 'true' })
  assert.equal(r.code, 1)
  assert.match(r.out, /PLAY_SERVICE_ACCOUNT_JSON secret is not set/)
})
