// Filters of the public API, phone numbers, and a task's reminder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isApiPhone, phoneDigits, wrongParam } from '../../lib/api-params'

test('a filter that is present but wrong is named; missing, empty and unknown ones are fine', () => {
  const rules = { contact_id: 'uuid', from: 'date', phone: 'phone', status: ['open', 'closed'] } as const
  assert.equal(wrongParam({}, rules), null)
  assert.equal(wrongParam({ contact_id: '', status: undefined, other: 'x' }, rules), null)
  assert.equal(wrongParam({ contact_id: '123' }, rules), 'contact_id')
  assert.equal(wrongParam({ from: '2026-13-01' }, rules), 'from')
  assert.equal(wrongParam({ status: 'complete' }, rules), 'status')
  assert.equal(wrongParam({ phone: '+966 50 123 4567', from: '2026-12-01', status: 'open', contact_id: '10000000-0000-4000-8000-000000000001' }, rules), null)
})

test('phones: digits, without 00', () => {
  assert.equal(phoneDigits('00966 50-123 4567'), '966501234567')
  assert.deepEqual(['123456', '1234567', '1234567890123456', ''].map(isApiPhone), [false, true, false, false])
})

test('a reminder moves with the due date only when it was the due time', async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://127.0.0.1:1'
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'k'
  const { reminderPatch } = await import('../../lib/crm/tasks')
  const mon = '2026-12-07T10:00:00+00:00', fri = '2026-12-11T10:00:00.000Z'
  assert.deepEqual(reminderPatch({ due_at: fri }, { due_at: mon, remind_at: mon }), { remind_at: fri, reminder_sent_at: null })
  assert.deepEqual(reminderPatch({ due_at: fri }, { due_at: mon, remind_at: null }), {}, 'no reminder stays')
  assert.deepEqual(reminderPatch({ due_at: fri }, { due_at: mon, remind_at: '2026-12-06T10:00:00Z' }), {}, 'an own time stays')
  assert.deepEqual(reminderPatch({ due_at: '2026-12-07T10:00:00.000Z' }, { due_at: mon, remind_at: mon }), {}, 'the same date is no change')
  assert.deepEqual(reminderPatch({ remind_at: '2026-12-07T10:00:30.000Z' }, { due_at: mon, remind_at: mon }), { remind_at: '2026-12-07T10:00:30.000Z' })
})
