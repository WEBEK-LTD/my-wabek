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
