// A typed deal value means the same on the website, in the API and in the app: npm run test:crm-gaps
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMoney, validateDealInput } from '../../lib/crm/logic'
import { parseAmount } from '../../mobile/src/lib/deals'

const TYPED: Record<string, number | null> = {
  // plain
  '0': 0, '1500': 1500, ' 1500.5 ': 1500.5, '1500.50': 1500.5,
  // decimal comma
  '1250,50': 1250.5, '99,9': 99.9, '12,5': 12.5, '0,75': 0.75, '1.234,50': 1234.5, '1.234.567,89': 1234567.89, '1 250,50': 1250.5, '1\u202f250,50': 1250.5,
  // thousands
  '1,234': 1234, '12,500': 12500, '1,234.5': 1234.5, '1,234,567': 1234567, '1.234.567': 1234567, '1,00,000.50': 100000.5, '1 250': 1250,
  // Arabic and Persian digits and separators
  '١٢٥٠': 1250, '١٢٥٠٫٥': 1250.5, '١٬٢٥٠٫٥٠': 1250.5, '١٬٢٥٠': 1250, '١٢٥٠،٥': 1250.5, '۱۲۵۰': 1250,
  // still being typed
  '12,': 12, '12.': 12,
  // refused: it can mean two amounts, or none
  '12.345': null, '0,125': null, '1234,567': null, '1,2345': null, '1,250.555': null, '1,25,50': null, '1.25,50': null, '1.234,567': null, '1,,5': null,
  '': null, ',5': null, '.5': null, '-5': null, '5 USD': null, 'abc': null,
}

test('typed amounts: same result in lib/crm/logic.ts and in the app', () => {
  for (const [typed, value] of Object.entries(TYPED)) {
    assert.equal(parseMoney(typed), value, `website and API: "${typed}"`)
    assert.equal(parseAmount(typed), value, `app: "${typed}"`)
  }
})

test('the API stores what was typed or answers with an error', () => {
  const value = (v: unknown) => { const r = validateDealInput({ title: 'Deal', value: v }, false); return r.ok ? r.values.value : r.errors }
  assert.equal(value('1250,50'), 1250.5)
  assert.equal(value(1250.5), 1250.5)
  assert.equal(value(''), 0)
  assert.deepEqual(value('1.250'), [{ field: 'value', code: 'invalid' }])
  assert.deepEqual(value('9999999999999'), [{ field: 'value', code: 'invalid' }])
})
