import test from 'node:test'
import assert from 'node:assert/strict'
import { baseDirection, hasRtl, visualRuns, wrapParagraph } from '@/lib/crm-support/arabic-shape'

test('direction detection', () => {
  assert.equal(hasRtl('Hello'), false)
  assert.equal(hasRtl('مرحبا'), true)
  assert.equal(baseDirection('123 مرحبا Hello'), 'rtl')
  assert.equal(baseDirection('Contract مرحبا'), 'ltr')
  assert.equal(baseDirection('2026', 'rtl'), 'rtl')
})

test('RTL line: runs in visual order, Latin and numbers kept, brackets mirrored', () => {
  const runs = visualRuns('العقد رقم 123 Hello (نهائي)', 'rtl')
  // visual order (left → right) starts with the last logical run
  assert.deepEqual(runs.map(r => r.rtl), [true, false, true])
  assert.equal(runs[1].text, '123 Hello')
  assert.equal(runs[0].text, ' )نهائي(') // logical order kept, brackets mirrored (fontkit reverses it)
  assert.equal(runs[2].text, 'العقد رقم ')
})

test('LTR line keeps run order', () => {
  const runs = visualRuns('Name: سارة, ok', 'ltr')
  assert.deepEqual(runs.map(r => r.text), ['Name: ', 'سارة', ', ok'])
})

test('wrapping breaks at spaces and cuts long words', () => {
  const width = (s: string) => s.length
  assert.deepEqual(wrapParagraph('aa bb cc dd', 5, width), ['aa bb', 'cc dd'])
  assert.deepEqual(wrapParagraph('abcdefgh', 3, width), ['abc', 'def', 'gh'])
  assert.deepEqual(wrapParagraph('', 3, width), [''])
})
