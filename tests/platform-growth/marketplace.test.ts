// Run: node --experimental-strip-types --no-warnings --import ./scripts/ts-test-loader.mjs --test tests/platform-growth/marketplace.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  MKT_SCOPES, aggregateRatings, checklistComplete, checklistFor, consentMatches, localized, revenueSplit, slugify, validateManifest,
} from '@/lib/platform-growth/marketplace/core'
import { generateInstallToken, hashToken, looksLikeInstallToken, signPayload, verifySignature } from '@/lib/platform-growth/marketplace/crypto'

const base = {
  name: 'Shop Sync',
  kind: 'integration',
  category: 'ecommerce',
  tagline: { en: 'Sync orders to WhatsApp', ar: 'زامن الطلبات مع واتساب' },
  description: { en: 'Sends order updates.' },
  scopes: ['send', 'contacts:write'],
  install_webhook_url: 'https://partner.example.com/wabek/install',
  support_email: 'help@partner.example.com',
  privacy_url: 'https://partner.example.com/privacy',
}

test('scope list matches API_KEY_PERMISSIONS in lib/api-key-auth.ts', () => {
  const src = readFileSync('lib/api-key-auth.ts', 'utf8')
  const m = src.match(/export const API_KEY_PERMISSIONS = \[([^\]]+)\]/)
  assert.ok(m)
  const list = m![1].split(',').map(s => s.trim().replace(/'/g, '')).filter(Boolean)
  assert.deepEqual([...MKT_SCOPES].sort(), list.sort())
})

test('valid integration manifest is normalised', () => {
  const r = validateManifest(base)
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.equal(r.manifest.slug, 'shop-sync')
  assert.equal(r.manifest.version, '1.0.0')
  assert.deepEqual(r.manifest.pricing, { model: 'free' })
  assert.deepEqual(r.manifest.scopes, ['send', 'contacts:write'])
})

test('manifest errors: http webhook, unknown scope, missing english, bad email', () => {
  const r = validateManifest({ ...base, install_webhook_url: 'http://x.example.com', scopes: ['send', 'admin'], description: { ar: 'وصف' }, support_email: 'nope' })
  assert.equal(r.ok, false)
  if (r.ok) return
  const f = r.errors.map(e => `${e.field}:${e.code}`)
  assert.ok(f.includes('install_webhook_url:https_required'))
  assert.ok(f.includes('scopes:unknown_scope'))
  assert.ok(f.includes('description:required'))
  assert.ok(f.includes('support_email:invalid'))
})

test('integrations need a webhook and scopes; scoped apps need a privacy URL', () => {
  const r = validateManifest({ ...base, install_webhook_url: '', scopes: [], privacy_url: '' })
  assert.equal(r.ok, false)
  if (r.ok) return
  const f = r.errors.map(e => `${e.field}:${e.code}`)
  assert.ok(f.includes('install_webhook_url:required'))
  assert.ok(f.includes('scopes:required'))
  const r2 = validateManifest({ ...base, privacy_url: undefined })
  assert.equal(r2.ok, false)
})

test('template pack: quick replies validated, no webhook needed without scopes', () => {
  const ok = validateManifest({
    name: 'Clinic replies', kind: 'template', category: 'support', tagline: 'Ready answers', description: 'Answers for clinics',
    scopes: [], support_email: 'a@b.co', template: { quick_replies: [{ title: 'Hours', message: 'We are open 9–5', shortcut: 'hours' }] },
  })
  assert.equal(ok.ok, true)
  const bad = validateManifest({
    name: 'X pack', kind: 'template', category: 'support', tagline: 'x', description: 'x', support_email: 'a@b.co',
    template: { quick_replies: [{ title: '', message: 'm', shortcut: 'bad shortcut' }] },
  })
  assert.equal(bad.ok, false)
  if (bad.ok) return
  assert.ok(bad.errors.some(e => e.field === 'template.quick_replies.0.title'))
  assert.ok(bad.errors.some(e => e.field === 'template.quick_replies.0.shortcut'))
})

test('pricing: one_time amount and currency', () => {
  const r = validateManifest({ ...base, pricing: { model: 'one_time', amount: '19.999', currency: 'usd' } })
  assert.equal(r.ok, true)
  if (r.ok) assert.deepEqual(r.manifest.pricing, { model: 'one_time', amount: 20, currency: 'USD' })
  assert.equal(validateManifest({ ...base, pricing: { model: 'one_time', amount: 0 } }).ok, false)
  assert.equal(validateManifest({ ...base, pricing: { model: 'monthly' } }).ok, false)
})

test('slugify and localized fallback', () => {
  assert.equal(slugify('  Café Orders!! '), 'cafe-orders')
  assert.equal(localized({ en: 'Hello', ar: 'مرحبا' }, 'ar'), 'مرحبا')
  assert.equal(localized({ en: 'Hello' }, 'tr'), 'Hello')
})

test('consent must list exactly the requested scopes', () => {
  assert.equal(consentMatches(['send', 'otp'], ['otp', 'send']), true)
  assert.equal(consentMatches(['send', 'otp'], ['send']), false)
  assert.equal(consentMatches(['send'], ['send', 'crm:write']), false)
  assert.equal(consentMatches([], undefined), true)
  assert.equal(consentMatches(['send'], undefined), false)
})

test('core has no Node built-ins (client-safe)', () => {
  assert.equal(/from 'node:|require\(/.test(readFileSync('lib/platform-growth/marketplace/core.ts', 'utf8')), false)
})

test('webhook signature round-trip, tampering and replay window', () => {
  const body = JSON.stringify({ event: 'app.installed' })
  const sig = signPayload('whsec_test', body, 1_700_000_000)
  assert.match(sig, /^t=1700000000,v1=[0-9a-f]{64}$/)
  assert.equal(verifySignature('whsec_test', sig, body, 1_700_000_100), true)
  assert.equal(verifySignature('whsec_test', sig, body + ' ', 1_700_000_100), false)
  assert.equal(verifySignature('whsec_other', sig, body, 1_700_000_100), false)
  assert.equal(verifySignature('whsec_test', sig, body, 1_700_001_000), false)
})

test('install tokens: format and hash', () => {
  const t = generateInstallToken()
  assert.equal(looksLikeInstallToken(t), true)
  assert.equal(looksLikeInstallToken('wbk_abc'), false)
  assert.equal(hashToken(t), hashToken(t))
  assert.notEqual(hashToken(t), hashToken(generateInstallToken()))
  assert.match(hashToken(t), /^[0-9a-f]{64}$/)
})

test('rating aggregation ignores invalid values', () => {
  assert.deepEqual(aggregateRatings([5, 4, 4]), { avg: 4.33, count: 3 })
  assert.deepEqual(aggregateRatings([5, 0, 6, 2.5]), { avg: 5, count: 1 })
  assert.deepEqual(aggregateRatings([]), { avg: 0, count: 0 })
})

test('revenue split is cent-exact', () => {
  assert.deepEqual(revenueSplit(19.99, 20), { gross: 19.99, platform: 4, partner: 15.99 })
  assert.deepEqual(revenueSplit(10, 0), { gross: 10, platform: 0, partner: 10 })
  assert.deepEqual(revenueSplit(10, 150), { gross: 10, platform: 10, partner: 0 })
  const s = revenueSplit(33.33, 33.33)
  assert.equal(Math.round((s.platform + s.partner) * 100), 3333)
})

test('review checklist depends on the app', () => {
  assert.deepEqual(checklistFor({ kind: 'template', install_webhook_url: null }).includes('webhook_sandbox_ok'), false)
  assert.equal(checklistFor({ kind: 'template', install_webhook_url: null }).includes('template_content_safe'), true)
  const app = { kind: 'integration' as const, install_webhook_url: 'https://x.example.com' }
  const all = Object.fromEntries(checklistFor(app).map(i => [i, true]))
  assert.equal(checklistComplete(app, all), true)
  assert.equal(checklistComplete(app, { ...all, scopes_minimal: false }), false)
  assert.equal(checklistComplete(app, { ...all, webhook_sandbox_ok: 'yes' }), false)
})
