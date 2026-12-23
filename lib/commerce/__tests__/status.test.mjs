import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approvalHold, canStoreMove, nextStatuses } from '../status'

test('a store moves its order to any later step, never back, and closes it once', () => {
  for (const [from, to, allowed] of [
    ['new', 'shipped', true], ['new', 'delivered', true], ['paid', 'delivered', true], ['delivered', 'returned', true], ['shipped', 'cancelled', true],
    ['shipped', 'confirmed', false], ['delivered', 'shipped', false], ['shipped', 'shipped', false], ['cancelled', 'shipped', false], ['returned', 'cancelled', false],
  ]) assert.equal(canStoreMove(from, to), allowed, `${from} → ${to}`)
})

test('an order waits while its discount is undecided or was refused', () => {
  assert.equal(approvalHold({ status: 'new', approval_status: 'pending' }), 'approval_pending')
  assert.equal(approvalHold({ status: 'new', approval_status: 'rejected' }), 'approval_rejected')
  assert.equal(approvalHold({ status: 'confirmed', approval_status: 'rejected' }), null)
  assert.equal(approvalHold({ status: 'new', approval_status: 'approved' }), null)
  assert.equal(approvalHold({ status: 'new' }), null)
})

test('an order that waits can only be cancelled', () => {
  assert.deepEqual(nextStatuses({ status: 'new', approval_status: 'pending' }), ['cancelled'])
  assert.deepEqual(nextStatuses({ status: 'new', approval_status: 'not_required' }), ['confirmed', 'paid', 'cancelled'])
})
