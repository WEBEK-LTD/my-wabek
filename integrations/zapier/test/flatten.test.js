'use strict'
// Offline check that the app flattens deliveries like WABEK's samples endpoint.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { flatten } = require('../lib')

test('deal payload is flattened with stages', () => {
  const f = flatten('deal.stage_changed', { deal: { id: 'd1', title: 'X' }, from_stage: { id: 's1', name: 'New' } })
  assert.equal(f.id, 'd1')
  assert.equal(f.from_stage__name, 'New')
})

test('flat payload keeps an id', () => {
  assert.equal(flatten('contact_created', { contact_id: 'c1', phone: '1' }).id, 'c1')
})
