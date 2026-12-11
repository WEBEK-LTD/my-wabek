import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeBranch, sanitizeHours, isOpenAt, localDayTime, isBranchEntity } from '../../lib/crm-branches/core'
import { applyBranch } from '../../lib/crm-branches/scope'

test('hours are validated, sorted and non-overlapping', () => {
  assert.deepEqual(sanitizeHours({ mon: [{ open: '14:00', close: '18:00' }, { open: '09:00', close: '13:00' }], sun: [] }),
    { mon: [{ open: '09:00', close: '13:00' }, { open: '14:00', close: '18:00' }], sun: [] })
  assert.equal(sanitizeHours({ mon: [{ open: '09:00', close: '08:00' }] }), null)
  assert.equal(sanitizeHours({ mon: [{ open: '09:00', close: '12:00' }, { open: '11:00', close: '13:00' }] }), null)
  assert.equal(sanitizeHours({ tue: [{ open: '9', close: '10:00' }] }), null)
})

test('branch input', () => {
  const r = sanitizeBranch({ name: ' Riyadh Olaya ', code: 'RUH-1', timezone: 'Asia/Riyadh', address: { city: 'Riyadh', map_url: 'http://x' }, instance_id: 'nope' })
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.values.name, 'Riyadh Olaya')
    assert.deepEqual(r.values.address, { city: 'Riyadh' })
    assert.equal(r.values.instance_id, null)
  }
  assert.deepEqual(sanitizeBranch({ name: 'X', code: 'bad code' }), { ok: false, error: 'invalid_code' })
  assert.deepEqual(sanitizeBranch({ name: 'X', timezone: 'Mars/Base' }), { ok: false, error: 'invalid_timezone' })
  assert.deepEqual(sanitizeBranch({}), { ok: false, error: 'invalid_name' })
})

test('open now in the branch time zone', () => {
  const hours = { mon: [{ open: '09:00', close: '17:00' }] }
  const monNoonRiyadh = new Date('2026-12-14T09:00:00Z') // Monday 12:00 in Riyadh (UTC+3)
  assert.deepEqual(localDayTime(monNoonRiyadh, 'Asia/Riyadh'), { day: 'mon', time: '12:00' })
  assert.equal(isOpenAt(hours, 'Asia/Riyadh', monNoonRiyadh), true)
  assert.equal(isOpenAt(hours, 'Asia/Riyadh', new Date('2026-12-14T15:00:00Z')), false)
  assert.equal(isOpenAt(hours, 'Asia/Riyadh', new Date('2026-12-15T09:00:00Z')), false)
  assert.ok(isBranchEntity('contacts') && !isBranchEntity('users'))
})

test('branch scope on queries', () => {
  const calls: string[] = []
  const q = { in: (c: string, v: string[]) => { calls.push(`in:${c}:${v.join('|')}`); return q }, eq: (c: string, v: string) => { calls.push(`eq:${c}:${v}`); return q }, is: (c: string) => { calls.push(`is:${c}`); return q } }
  applyBranch(q, null, null); assert.deepEqual(calls, [])
  applyBranch(q, ['a', 'b'], null); assert.deepEqual(calls, ['in:branch_id:a|b'])
  calls.length = 0; applyBranch(q, null, 'none'); assert.deepEqual(calls, ['is:branch_id'])
  calls.length = 0; applyBranch(q, ['a'], 'x', 'contact.branch_id'); assert.deepEqual(calls, ['in:contact.branch_id:a', 'eq:contact.branch_id:x'])
  calls.length = 0; applyBranch(q, [], null); assert.deepEqual(calls, ['in:branch_id:00000000-0000-0000-0000-000000000000'])
})
