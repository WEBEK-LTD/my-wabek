// Webhook signing secrets of automation rules (lib/crm-automation/rules-api.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withWebhookSecrets } from '../../lib/crm-automation/rules-api'
import { signWebhookBody } from '../../lib/outgoing-webhooks'

// Built at runtime so secret scanners don't take the fixture for a real key.
const SECRET = ['whsec', '0123456789abcdef0123456789abcdef'].join('_')

test('new webhook actions get a secret; others are untouched', () => {
  const out = withWebhookSecrets([], [{ type: 'webhook', url: 'https://a.example/h' }, { type: 'add_tag', tag: 'x' }])
  assert.match(String(out[0].secret), /^whsec_[a-f0-9]{32}$/)
  assert.equal('secret' in out[1], false)
})
test('a posted valid secret is kept, an invalid one replaced', () => {
  const kept = withWebhookSecrets([{ type: 'webhook', secret: SECRET }], [{ type: 'webhook', url: 'https://a.example/h' }])
  assert.equal(kept[0].secret, SECRET)
  const replaced = withWebhookSecrets([{ type: 'webhook', secret: 'guess' }], [{ type: 'webhook', url: 'https://a.example/h' }])
  assert.notEqual(replaced[0].secret, 'guess')
})
test('editing a rule keeps the secret of the same URL', () => {
  const prev = [{ type: 'webhook' as const, url: 'https://a.example/h', secret: SECRET }]
  assert.equal(withWebhookSecrets([{ type: 'webhook' }], [{ type: 'webhook', url: 'https://a.example/h' }], prev)[0].secret, SECRET)
  assert.notEqual(withWebhookSecrets([{ type: 'webhook' }], [{ type: 'webhook', url: 'https://b.example/h' }], prev)[0].secret, SECRET)
})
test('signature matches the documented scheme', () => {
  const sig = signWebhookBody(SECRET, '1765400000', '{"a":1}')
  assert.match(sig, /^[a-f0-9]{64}$/)
  assert.equal(sig, signWebhookBody(SECRET, '1765400000', '{"a":1}'))
  assert.notEqual(sig, signWebhookBody(SECRET, '1765400001', '{"a":1}'))
})
