// Phones and typed digits in the app: mobile/src/lib/digits.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { dialDigits, latinDigits, phoneKind } from '../../mobile/src/lib/digits'

test('Arabic and Persian digits are read like 0-9', () => {
  assert.equal(latinDigits('٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹'), '0123456789 0123456789')
  assert.equal(latinDigits('١٢٫٥'), '12.5')
  assert.equal(latinDigits('١٬٢٥٠'), '1,250')
  assert.equal(latinDigits(null), '')
})

test('a stand-in for a phone is never shown or called', () => {
  assert.deepEqual(phoneKind('x-ig-17841400000'), { kind: 'channel', channel: 'instagram' })
  assert.deepEqual(phoneKind('x-em-abc'), { kind: 'channel', channel: 'email' })
  assert.deepEqual(phoneKind('x-zz-1'), { kind: 'none' })
  assert.deepEqual(phoneKind('anon-1234567'), { kind: 'none' })
  assert.deepEqual(phoneKind('123456789012345@lid'), { kind: 'hidden' })
  assert.deepEqual(phoneKind('pending'), { kind: 'none' })
  assert.deepEqual(phoneKind(undefined), { kind: 'none' })
  for (const p of ['x-ig-17841400000', 'x-sms-1234567', 'anon-1234567', '123456789012345@lid', '12345-678@g.us', '', null]) assert.equal(dialDigits(p), '', String(p))
})

test('a number is written with + and called with its digits', () => {
  assert.deepEqual(phoneKind('201005550001'), { kind: 'number', text: '+201005550001' })
  assert.deepEqual(phoneKind('+20 100 555 0001'), { kind: 'number', text: '+20 100 555 0001' })
  assert.equal(dialDigits('+20 100 555 0001'), '201005550001')
  assert.equal(dialDigits('٢٠١٠٠٥٥٥٠٠٠١'), '201005550001')
})
