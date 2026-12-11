import test from 'node:test'
import assert from 'node:assert/strict'
import { missingVariables, renderTemplate, templateVariables } from '@/lib/crm-support/template'
import { sha256Hex } from '@/lib/crm-support/hash'

test('variables are listed once, in order (Arabic names allowed)', () => {
  assert.deepEqual(templateVariables('Hi {{contact_name}}, total {{ amount }} — {{contact_name}} {{المبلغ}}'), ['contact_name', 'amount', 'المبلغ'])
})

test('render fills values and keeps unknown placeholders', () => {
  assert.equal(renderTemplate('Dear {{name}}, pay {{amount}}', { name: 'Sara' }), 'Dear Sara, pay {{amount}}')
  assert.equal(renderTemplate('Pay {{amount}}', {}, { blank: '____' }), 'Pay ____')
  assert.deepEqual(missingVariables('{{a}} {{b}}', { a: 'x', b: ' ' }), ['b'])
})

test('sha256', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})
