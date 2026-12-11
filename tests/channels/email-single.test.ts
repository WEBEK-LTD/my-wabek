// One marketing email outside a campaign (CRM journey email step):
// the gate (lib/email-marketing/core.ts singleSendBlock) and the body blocks
// rendered with the campaign footer / unsubscribe link.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { singleSendBlock } from '../../lib/email-marketing/core'
import { renderEmail, textEmailBlocks } from '../../lib/email-marketing/blocks'

const ok = { planAllows: true, ready: true, email: 'a@b.co', subject: 'Hello {{first_name}}', body: 'Hi', suppressed: false, limit: 100, usedThisMonth: 3 }

test('single send gate: same rules as campaigns, in order', () => {
  assert.equal(singleSendBlock(ok), null)
  assert.equal(singleSendBlock({ ...ok, planAllows: false }), 'plan_feature')
  assert.equal(singleSendBlock({ ...ok, ready: false }), 'not_configured')
  assert.equal(singleSendBlock({ ...ok, email: null }), 'invalid_email')
  assert.equal(singleSendBlock({ ...ok, subject: '  ' }), 'empty')
  assert.equal(singleSendBlock({ ...ok, body: '' }), 'empty')
  assert.equal(singleSendBlock({ ...ok, suppressed: true }), 'suppressed')
  // plan without the feature wins over everything else
  assert.equal(singleSendBlock({ ...ok, planAllows: false, suppressed: true, usedThisMonth: 1000 }), 'plan_feature')
})

test('single send gate: monthly allowance (shared with campaigns)', () => {
  assert.equal(singleSendBlock({ ...ok, limit: 100, usedThisMonth: 99 }), null)
  assert.equal(singleSendBlock({ ...ok, limit: 100, usedThisMonth: 100 }), 'limit')
  assert.equal(singleSendBlock({ ...ok, limit: 0, usedThisMonth: 0 }), 'limit')
  assert.equal(singleSendBlock({ ...ok, limit: -1, usedThisMonth: 1_000_000 }), null)
})

test('journey email body: one text block, rendered with footer and unsubscribe link', () => {
  assert.deepEqual(textEmailBlocks('   '), [])
  const blocks = textEmailBlocks('Hello {{first_name|there}}\n\nSecond paragraph')
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].type, 'text')
  const unsub = 'https://app.example/email/unsubscribe?t=abc'
  const { html, text } = renderEmail(blocks, {
    subject: 'Hi', lang: 'en', company: 'Acme', address: '1 Main St', unsubscribeUrl: unsub,
    footer: { reason: 'You are a customer of Acme.', unsubscribe: 'Unsubscribe' }, merge: { name: 'Sara Lee', email: 'a@b.co' },
  })
  assert.ok(html.includes('Sara'))
  assert.ok(html.includes('Second paragraph'))
  assert.ok(html.includes(unsub))
  assert.ok(html.includes('1 Main St'))
  assert.ok(text.includes(`Unsubscribe: ${unsub}`))
  assert.ok(!html.includes('/api/public/email/o?')) // no open pixel outside a campaign
})
