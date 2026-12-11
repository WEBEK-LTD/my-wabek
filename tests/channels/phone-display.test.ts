import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canUseWhatsApp, contactLabel, phoneText } from '../../lib/channels/phone-display'
import { placeholderPhone } from '../../lib/channels/types'

const ig = placeholderPhone('instagram', 'acct1', '17841400000000001')
const tg = placeholderPhone('telegram', 'bot1', '123456789')

test('canUseWhatsApp: real numbers only', () => {
  assert.equal(canUseWhatsApp('966501234567'), true)
  assert.equal(canUseWhatsApp('+20 100 123 4567'), true)
  assert.equal(canUseWhatsApp(ig), false)
  assert.equal(canUseWhatsApp(tg), false)
  assert.equal(canUseWhatsApp('x-em-abc-def'), false)
  assert.equal(canUseWhatsApp('a@b.co'), false)
  assert.equal(canUseWhatsApp(''), false)
  assert.equal(canUseWhatsApp(null), false)
  assert.equal(canUseWhatsApp(undefined), false)
  assert.equal(canUseWhatsApp('123'), false)
})

test('phoneText: "+" prefix for numbers, blank for placeholders', () => {
  assert.equal(phoneText('966501234567'), '+966501234567')
  assert.equal(phoneText('+966501234567'), '+966501234567')
  assert.equal(phoneText(ig), '')
  assert.equal(phoneText(tg), '')
  assert.equal(phoneText(null), '')
})

test('contactLabel: name, then real phone, then fallback', () => {
  assert.equal(contactLabel({ name: 'Sara', phone: ig }), 'Sara')
  assert.equal(contactLabel({ name: null, phone: '201001234567' }), '+201001234567')
  assert.equal(contactLabel({ name: null, phone: ig }), '')
  assert.equal(contactLabel({ name: '', phone: tg }, '—'), '—')
  assert.equal(contactLabel(null, '—'), '—')
})
