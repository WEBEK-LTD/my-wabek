import { test } from 'node:test'
import assert from 'node:assert/strict'
import { symbolOrder } from '../../lib/symbol-order'
import { symbolOrder as inApp } from '../../mobile/src/lib/symbol-order'

test('Arabic amounts keep the sign after its letters', () => {
  assert.equal(symbolOrder('10 US$'), '10 US$\u200e')
  assert.equal(symbolOrder(symbolOrder('620 E£')), '620 E£\u200e')
  for (const s of ['$10', 'US$10'.replace('US', ''), '10 ج.م.', '10 €', 'EGP 5']) assert.equal(symbolOrder(s), s)
  for (const s of ['10 US$', '620 E£', '$10', '10 ج.م.', '10 €', 'EGP 5']) assert.equal(inApp(s), symbolOrder(s), 'the app writes them the same way')
})
