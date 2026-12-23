import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planRollback, rollbackAllowed, ROLLBACK_DAYS } from '../../lib/integrations/importers/rollback'

const finished = '2026-12-01T10:00:00.000Z'

test('rollbackAllowed: done batches within the window only', () => {
  const now = Date.parse(finished) + 86400000
  assert.deepEqual(rollbackAllowed({ status: 'done', finished_at: finished }, now), { ok: true })
  assert.equal(rollbackAllowed({ status: 'rolled_back', finished_at: finished }, now).reason, 'already')
  assert.equal(rollbackAllowed({ status: 'done', finished_at: finished, rolled_back_at: finished }, now).reason, 'already')
  assert.equal(rollbackAllowed({ status: 'done', finished_at: finished, dry_run: true }, now).reason, 'dry_run')
  assert.equal(rollbackAllowed({ status: 'failed', finished_at: finished }, now).reason, 'not_finished')
  assert.equal(rollbackAllowed({ status: 'done', finished_at: finished }, Date.parse(finished) + (ROLLBACK_DAYS + 1) * 86400000).reason, 'expired')
})

test('planRollback: delete created, restore updated, delete notes, keep edited contacts', () => {
  const plan = planRollback([
    { contact_id: 'c1', note_id: null, action: 'created', before: null },
    { contact_id: 'c2', note_id: null, action: 'updated', before: { name: 'Old', email: null, tags: ['a'], variables: { x: '1' } } },
    { contact_id: 'c3', note_id: null, action: 'created', before: null },
    { contact_id: 'c1', note_id: 'n1', action: 'note', before: null },
    { contact_id: 'gone', note_id: null, action: 'created', before: null },
  ], [
    { id: 'c1', updated_at: finished },
    { id: 'c2', updated_at: '2026-12-01T10:01:00.000Z' }, // within the grace minute
    { id: 'c3', updated_at: '2026-12-02T09:00:00.000Z' }, // edited the next day → kept
  ], finished)
  assert.deepEqual(plan.deleteContacts, ['c1'])
  assert.deepEqual(plan.restore, [{ id: 'c2', patch: { name: 'Old', email: null, tags: ['a'], variables: { x: '1' } } }])
  assert.deepEqual(plan.deleteNotes, ['n1'])
  assert.equal(plan.kept, 1)
})

test('planRollback: takes back only what the import wrote and nobody changed since', () => {
  const before = { name: null, email: 'old@x.com', tags: ['a'], variables: { city: 'Riyadh', plan: '' } }
  const set = { name: 'Imported', email: 'new@x.com', tags: ['a', 'import'], variables: { city: 'Riyadh', plan: 'gold', size: 'L' } }
  const plan = planRollback([
    { contact_id: 'c1', note_id: null, action: 'updated', before: { ...before, set } },
    { contact_id: 'c2', note_id: null, action: 'updated', before: { ...before, set } },
    { contact_id: 'c3', note_id: null, action: 'updated', before: { ...before, set: { tags: ['a', 'import'] } } },
  ], [
    // A chatbot tagged it after the import (updated_at does not change).
    { id: 'c1', updated_at: finished, name: 'Imported', email: 'new@x.com', tags: ['a', 'import', 'from-bot'], variables: { city: 'Riyadh', plan: 'gold', size: 'L', score: '5' } },
    // An agent corrected the name, the e-mail and one field a day later.
    { id: 'c2', updated_at: '2026-12-02T09:00:00.000Z', name: 'Agent', email: 'agent@x.com', tags: ['a', 'import'], variables: { city: 'Jeddah', plan: 'silver', size: 'L' } },
    // The tag was already removed by hand: nothing left to take back.
    { id: 'c3', updated_at: '2026-12-02T09:00:00.000Z', name: null, email: null, tags: ['a'], variables: {} },
  ], finished)
  assert.deepEqual(plan.restore, [
    { id: 'c1', patch: { name: null, email: 'old@x.com', tags: ['a', 'from-bot'], variables: { city: 'Riyadh', plan: '', score: '5' } } },
    { id: 'c2', patch: { tags: ['a'], variables: { city: 'Jeddah', plan: 'silver' } } },
  ])
  assert.equal(plan.kept, 1)
  assert.deepEqual(plan.deleteContacts, [])
})
