import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { supportNumberLabel } from '../../lib/billing/support-number-label'
import { checkoutGate, normalizeWhatsAppNumber, normalizeWhatsAppNumbers, requestLang, settingEnabled, webCheckoutDisabledMessage } from '../../lib/billing/web-checkout'

test('the switch is OFF unless explicitly true', () => {
  for (const v of [true, 'true', 1, '1']) assert.equal(settingEnabled(v), true, String(v))
  for (const v of [false, 'false', 0, '0', null, undefined, '', 'yes', {}]) assert.equal(settingEnabled(v), false, String(v))
})

test('OFF: WABEK checkout (platform, platform-billed reseller, legacy Connect) → 403 web_checkout_disabled', () => {
  for (const mode of [null, 'platform', 'connect'] as const) {
    const g = checkoutGate({ enabled: false, resellerMode: mode }, 'en')
    assert.equal(g?.status, 403, String(mode))
    assert.equal(g?.body.code, 'web_checkout_disabled')
  }
})

test('OFF: resellers billing with their OWN Stripe keys keep their checkout', () => {
  assert.equal(checkoutGate({ enabled: false, resellerMode: 'own_keys' }), null)
})

test('ON: everything goes through', () => {
  for (const mode of [null, 'platform', 'connect', 'own_keys'] as const) assert.equal(checkoutGate({ enabled: true, resellerMode: mode }), null)
})

test('localized refusal message (en / ar)', () => {
  assert.match(webCheckoutDisabledMessage('en'), /contact our support team/)
  assert.match(webCheckoutDisabledMessage('ar-EG'), /الدعم/)
  assert.equal(checkoutGate({ enabled: false, resellerMode: null }, 'ar')?.body.error, webCheckoutDisabledMessage('ar'))
  assert.equal(requestLang({ headers: { 'accept-language': 'ar-EG,ar;q=0.9' } }), 'ar')
  assert.equal(requestLang({ headers: { 'accept-language': 'ar' }, body: { lang: 'en' } }), 'en')
  assert.equal(requestLang({ cookies: { wabek_lang: 'ar' } }), 'ar')
  assert.equal(requestLang({}), 'en')
})

test('support WhatsApp number: digits only, hidden when empty or implausible', () => {
  assert.equal(normalizeWhatsAppNumber('+20 100 123 4567'), '201001234567')
  assert.equal(normalizeWhatsAppNumber(''), '')
  assert.equal(normalizeWhatsAppNumber('12345'), '')
  assert.equal(normalizeWhatsAppNumber(null), '')
})

test('several support numbers: any separator, no repeats, bad ones left out', () => {
  const three = ['447700900001', '905000000001', '201000000001']
  for (const sep of [', ', ' ', '\n', '; ', '، ']) assert.deepEqual(normalizeWhatsAppNumbers(three.map(n => `+${n}`).join(sep)), three, JSON.stringify(sep))
  assert.deepEqual(normalizeWhatsAppNumbers('+44 7700 900001'), ['447700900001'])
  assert.deepEqual(normalizeWhatsAppNumbers('+447700900001, 12, +447700900001'), ['447700900001'])
  for (const v of ['', null, undefined, {}]) assert.deepEqual(normalizeWhatsAppNumbers(v), [])
})

test('a support number is shown with its country in the customer’s language', () => {
  assert.deepEqual(supportNumberLabel('447700900001', 'en'), { country: 'United Kingdom', shown: '+44 7700 900001' })
  assert.deepEqual(supportNumberLabel('201000000001', 'ar'), { country: 'مصر', shown: '+20 100 000 0001' })
  assert.deepEqual(supportNumberLabel('905000000001', 'en').shown, '+90 500 000 00 01')
  assert.deepEqual(supportNumberLabel('15550000001', 'en'), { country: '', shown: '+15550000001' })
})

/** Every file under dir with one of the extensions. */
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(f)) out.push(p)
  }
  return out
}

test('every WABEK Stripe Checkout entry point is behind the switch', () => {
  const root = new URL('../../', import.meta.url).pathname
  const callers = [...walk(join(root, 'pages')), ...walk(join(root, 'lib')), ...walk(join(root, 'components'))]
    .filter(f => !f.endsWith('lib/stripe.ts'))
    .filter(f => /\b(createCheckoutSession|createResellerCheckoutSession)\(/.test(readFileSync(f, 'utf8')))
    .map(f => f.slice(root.length))
  assert.deepEqual(callers, ['pages/api/billing/index.ts'], 'a new checkout caller must use checkoutGate()')
  const src = readFileSync(join(root, 'pages/api/billing/index.ts'), 'utf8')
  const gate = src.indexOf('checkoutGate({ enabled: await isWebCheckoutEnabled()')
  assert.ok(gate > 0, 'POST checkout checks the switch')
  assert.ok(gate < src.indexOf('createResellerCheckoutSession({'), 'before the reseller checkout')
  assert.ok(gate < src.indexOf('createCheckoutSession({'), 'before the platform checkout')
  // Portal / cancel stay reachable for legacy Stripe subscriptions.
  assert.ok(src.indexOf("action === 'portal'") > 0 && src.indexOf("action === 'cancel'") > 0)
})

test('the mobile app never links to web billing', () => {
  const root = new URL('../../mobile/src/', import.meta.url).pathname
  for (const f of walk(root)) {
    const s = readFileSync(f, 'utf8')
    assert.ok(!/dashboard\/billing|\/pricing['"`]|wa\.me\/\$\{.*support/.test(s), f)
  }
})
