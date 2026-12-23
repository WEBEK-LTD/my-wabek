import { test } from 'node:test'
import assert from 'node:assert/strict'
import { symbolOrder } from '../../lib/symbol-order'
import { formatMoney } from '../../mobile/src/lib/money'

test('Arabic amounts keep the sign after its letters', () => {
  assert.equal(symbolOrder('10 US$'), '10 US$\u200e')
  assert.equal(symbolOrder(symbolOrder('620 E£')), '620 E£\u200e')
  for (const s of ['$10', 'US$10'.replace('US', ''), '10 ج.م.', '10 €', 'EGP 5']) assert.equal(symbolOrder(s), s)
  assert.ok(formatMoney(5, 'USD', 'ar').endsWith('US$\u200e'))
  assert.equal(formatMoney(5, 'USD', 'en'), '$5')
})
