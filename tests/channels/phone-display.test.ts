import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canUseWhatsApp, contactLabel, phoneText } from '../../lib/channels/phone-display'
import { displayPhone, placeholderPhone, waAddress } from '../../lib/channels/types'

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

test('a number WhatsApp hides is never shown or used as a phone, but can be answered', () => {
  const hidden = '123456789012345@lid'
  assert.equal(canUseWhatsApp(hidden), false)
  assert.equal(waAddress(hidden), hidden)
  assert.equal(waAddress('+20 100 123 4567'), '201001234567')
  assert.equal(displayPhone(hidden), 'Hidden number')
  const g = globalThis as { document?: unknown }
  g.document = { documentElement: { lang: 'ar' } }
  assert.equal(displayPhone(hidden), 'رقم مخفي')
  delete g.document
})
