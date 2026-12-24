// The app's texts for server error codes: mobile/src/i18n/errors.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { FAILURE_REASONS } from '../../lib/message-logs/reasons'
import { ERROR_DICTS, codeText, statusText } from '../../mobile/src/i18n/errors'

test('both languages have every text, with the same placeholders', () => {
  const { en, ar } = ERROR_DICTS
  assert.deepEqual(Object.keys(ar), Object.keys(en))
  for (const k of Object.keys(en) as (keyof typeof en)[]) {
    assert.ok(/[\u0600-\u06FF]/.test(ar[k]), `${k}: Arabic`)
    assert.ok(!/[\u0600-\u06FF]/.test(en[k]), `${k}: English`)
    assert.deepEqual((ar[k].match(/\{\w+\}/g) || []).sort(), (en[k].match(/\{\w+\}/g) || []).sort(), k)
  }
})

test('every reason a message can be refused for has a text', () => {
  // Reasons of API keys and of scheduled sends: the app never sends that way. The last two say nothing.
  const elsewhere = ['api_plan', 'api_permission', 'rate_limited_api', 'duplicate_request', 'too_late', 'unknown', 'meta_generic']
  const missing = FAILURE_REASONS.filter(r => !elsewhere.includes(r) && !codeText(r, {}, 'ar'))
  assert.deepEqual(missing, [])
})

test('codes, their other names and their numbers', () => {
  assert.match(codeText('outside_window', {}, 'en')!, /24 hours/)
  assert.equal(codeText('CRM_NOT_MIGRATED', {}, 'en'), codeText('not_ready', {}, 'en'))
  assert.equal(codeText('plan_limit_deals', {}, 'ar'), codeText('plan_limit', {}, 'ar'))
  assert.match(codeText('file_too_large', { max_mb: 16 }, 'en')!, /16/)
  assert.ok(!/\{|undefined|null/.test(codeText('file_too_large', {}, 'en')!))
  assert.match(codeText('login_locked', { minutes: 12 }, 'ar')!, /12/)
  assert.match(codeText('stage_limit', { max: 20 }, 'en')!, /20/)
  assert.match(codeText('hidden_deals', { hidden: 3 }, 'en')!, /3/)
  assert.equal(codeText('proof_missing', { missing: ['photo', 'cash'] }, 'en'), 'Add the required proof first: photo, cash received.')
  assert.match(codeText('proof_missing', { missing: ['photo', 'otp'] }, 'ar')!, /صورة، رمز التسليم/)
  assert.equal(codeText('something_new', {}, 'en'), null)
  assert.equal(codeText('constructor', {}, 'en'), null)
  assert.equal(codeText(undefined, {}, 'en'), null)
})

test('no unfilled placeholder is ever shown', () => {
  for (const k of Object.keys(ERROR_DICTS.en)) {
    const text = codeText(k, {}, 'en')
    if (text && !['login_locked', 'proof_missing'].includes(k)) assert.ok(!/\{/.test(text), `${k}: ${text}`)
  }
})

test('answers without a code are explained by their status', () => {
  assert.equal(statusText(429, 'en'), codeText('rate_limited', {}, 'en'))
  assert.equal(statusText(502, 'ar'), codeText('server_error', {}, 'ar'))
  assert.equal(statusText(400, 'ar'), null)
})
