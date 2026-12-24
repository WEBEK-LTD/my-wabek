import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FAILURE_REASONS, errorFromMeta, failureReason, metaErrorCode, normaliseCode, waWebErrorCode } from '../../lib/message-logs/reasons'

test('Meta Cloud API codes map to their reason', () => {
  const cases: Array<[unknown, string]> = [
    [131026, 'not_on_whatsapp'], ['131047', 'outside_window'], [131048, 'spam_limit'], [131051, 'unsupported_type'],
    [131056, 'pair_limit'], [130429, 'rate_limit'], [131049, 'ecosystem_limit'], [131050, 'marketing_opt_out'],
    [132000, 'template_params'], [132001, 'template_missing'], [132012, 'template_params'], [132015, 'template_paused'],
    [132016, 'template_disabled'], [132007, 'template_format'], [470, 'outside_window'], [1013, 'not_on_whatsapp'],
    [190, 'token_expired'], [368, 'policy_block'], [131031, 'account_locked'], [131042, 'payment_issue'], [133010, 'number_not_registered'],
    [131052, 'media_error'], [131000, 'meta_generic'], [131016, 'meta_unavailable'],
  ]
  for (const [code, reason] of cases) assert.equal(failureReason(code), reason, `code ${code}`)
})

test('unknown 132xxx codes are template problems, unknown 13xxxx codes generic Meta errors', () => {
  assert.equal(failureReason(132068), 'template_format')
  assert.equal(failureReason(131999), 'meta_generic')
  assert.equal(failureReason(999999), 'unknown')
})

test('WABEK and gateway codes, any case', () => {
  assert.equal(failureReason('plan_limit'), 'plan_limit')
  assert.equal(failureReason('PLAN_LIMIT'), 'plan_limit')
  assert.equal(failureReason('OPTED_OUT'), 'opted_out')
  assert.equal(failureReason('blocked'), 'blocked_contact')
  assert.equal(failureReason('budget_cap'), 'budget_cap')
  assert.equal(failureReason('account_suspended'), 'account_suspended')
  assert.equal(failureReason('NO_INSTANCE'), 'no_instance')
  assert.equal(failureReason('MISSING_TO'), 'validation')
  assert.equal(failureReason('invalid_phone'), 'invalid_recipient')
  assert.equal(failureReason('plan_no_api'), 'api_plan')
  assert.equal(failureReason('permission_denied'), 'api_permission')
  assert.equal(failureReason('rate_limited'), 'rate_limited_api')
  assert.equal(failureReason('idempotency_in_progress'), 'duplicate_request')
  assert.equal(failureReason('OUTSIDE_WINDOW'), 'outside_window')
})

test('WhatsApp Web errors: classified from the bridge message', () => {
  assert.equal(waWebErrorCode('[wa-web] POST /instance/x/send failed (400): Instance not connected'), 'wa_web_disconnected')
  assert.equal(waWebErrorCode('Instance not found and restore failed: No saved credentials'), 'wa_web_disconnected')
  assert.equal(waWebErrorCode('WA Web server unreachable: fetch failed'), 'wa_web_unreachable')
  assert.equal(waWebErrorCode('[wa-web] POST /instance/x/send failed (502): Server error 502'), 'wa_web_unreachable')
  assert.equal(waWebErrorCode('WA Web server did not answer'), 'wa_web_timeout')
  assert.equal(waWebErrorCode('Instance not found and restore failed: WA Web server did not answer'), 'wa_web_disconnected')
  assert.equal(waWebErrorCode('rate-overlimit'), 'wa_web_rate_limit')
  assert.equal(waWebErrorCode('The number is not on WhatsApp'), 'wa_web_not_on_whatsapp')
  assert.equal(waWebErrorCode('boom'), 'wa_web_failed')
  assert.equal(failureReason('wa_web_disconnected'), 'disconnected')
  assert.equal(failureReason('wa_web_rate_limit'), 'rate_limit')
  assert.equal(failureReason('wa_web_not_on_whatsapp'), 'not_on_whatsapp')
  assert.equal(failureReason('wa_web_failed'), 'unknown')
  assert.equal(failureReason('wa_web_timeout'), 'not_confirmed')
})

test('message text is used when the code is missing or unknown', () => {
  assert.equal(failureReason(null, '(#131047) Re-engagement message'), 'outside_window')
  assert.equal(failureReason(undefined, 'Recipient has opted out'), 'opted_out')
  assert.equal(failureReason('', 'Monthly message limit reached for your plan'), 'plan_limit')
  assert.equal(failureReason(null, 'Instance not connected'), 'disconnected')
  assert.equal(failureReason('weird', 'Error validating access token: Session has expired'), 'token_expired')
  assert.equal(failureReason(null, 'Send failed (WhatsApp Web)'), 'unknown')
  assert.equal(failureReason(null, null), 'unknown')
})

test('normaliseCode handles numbers, numeric strings, (#code) and names', () => {
  assert.equal(normaliseCode(131026), '131026')
  assert.equal(normaliseCode(' 0131026 '), '131026')
  assert.equal(normaliseCode('(#100) Invalid parameter'), '100')
  assert.equal(normaliseCode('PLAN_LIMIT'), 'plan_limit')
  assert.equal(normaliseCode(''), null)
  assert.equal(normaliseCode(null), null)
})

test('errorFromMeta reads the stored spellings', () => {
  assert.deepEqual(errorFromMeta({ error_code: 131026, error_msg: 'Message undeliverable' }), { code: '131026', message: 'Message undeliverable' })
  assert.deepEqual(errorFromMeta({ code: 'invalid_phone', error: 'Invalid phone number' }), { code: 'invalid_phone', message: 'Invalid phone number' })
  assert.deepEqual(errorFromMeta(null), { code: null, message: null })
  assert.deepEqual(errorFromMeta({ source: 'api' }), { code: null, message: null })
})

test('metaErrorCode reads axios Graph errors', () => {
  assert.equal(metaErrorCode({ response: { data: { error: { code: 131047 } } } }), '131047')
  assert.equal(metaErrorCode(new Error('x')), null)
})

test('every reason is a known key', () => {
  for (const c of [131026, 'plan_limit', 'x', 470, 'wa_web_failed']) assert.ok((FAILURE_REASONS as readonly string[]).includes(failureReason(c)))
})
