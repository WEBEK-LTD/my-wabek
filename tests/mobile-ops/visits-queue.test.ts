// Offline visits of the app (mobile/src/lib/field/queue.ts) against the server's own merge rule.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyResults, changeVisit, photoRefused, putPack, storeKey, withWaiting, type OpResult, type Queue, type UpdateOp, type Visit } from '../../mobile/src/lib/field/queue'
import { mergeVisit, type VisitState } from '../../lib/field-team/core/visits'

const visit = (over: Partial<Visit> = {}): Visit => ({
  id: 'v1', contact_id: 'c1', rep_id: 'r1', planned_date: '2026-12-23', route_position: 1, status: 'planned', purpose: null, outcome: null, notes: null, photos: [],
  checkin_at: null, checkin_lat: null, checkin_lng: null, checkin_accuracy_m: null, checkin_distance_m: null, checkout_at: null, checkout_lat: null, checkout_lng: null, version: 1, client_id: null, ...over,
})
const setup = (v = visit()) => {
  const q: Queue = { pack: null, ops: [], photos: [], messages: [] }
  putPack(q, { date: '2026-12-23', visits: [v], contacts: [], generated_at: 'x' })
  let n = 0
  return { q, id: () => `op-${++n}` }
}
/** What POST /api/field/sync does with one operation. */
const server = (row: Visit, op: UpdateOp): { row: Visit; res: OpResult } => {
  const state = Object.fromEntries(Object.keys(op.base).map(k => [k, (row as unknown as Record<string, unknown>)[k]])) as unknown as VisitState
  const base = { ...state, ...op.base } as VisitState
  const m = mergeVisit(base, { ...base, ...op.changes } as VisitState, state)
  const next = { ...row, ...m.merged, version: row.version + 1 } as Visit
  return { row: next, res: { op_id: op.op_id, ok: true, visit: next, conflicts: m.conflicts as string[] } }
}
const send = (q: Queue) => { const batch = q.ops.slice(); batch.forEach(o => { o.sent = true }); return batch }

test('an edit made while the check-in is being sent is kept and sent next', () => {
  const { q, id } = setup()
  changeVisit(q, 'v1', { checkin_at: '2026-12-23T09:00:00Z' }, id)
  const batch = send(q)
  changeVisit(q, 'v1', { outcome: 'order' }, id)
  changeVisit(q, 'v1', { notes: 'wants 20 boxes' }, id)
  assert.equal(q.ops.length, 2)
  assert.deepEqual((batch[0] as UpdateOp).changes, { checkin_at: '2026-12-23T09:00:00Z', status: 'in_progress' })

  const a = server(visit(), batch[0] as UpdateOp)
  assert.equal(applyResults(q, batch, [a.res]), 1)
  assert.equal(q.ops.length, 1)
  assert.equal(q.pack!.visits[0].outcome, 'order')
  assert.equal(q.pack!.visits[0].notes, 'wants 20 boxes')
  assert.equal(q.pack!.visits[0].status, 'in_progress')

  const b = server(a.row, send(q)[0] as UpdateOp)
  assert.deepEqual(b.res.conflicts, [])
  assert.equal(b.row.outcome, 'order')
  assert.equal(b.row.status, 'in_progress')
  applyResults(q, q.ops.slice(), [b.res])
  assert.equal(q.ops.length, 0)
  assert.deepEqual(q.messages, [])
})

test('the answer was lost: the sent operation stays as it was, later edits are not swallowed as a repeat', () => {
  const { q, id } = setup()
  changeVisit(q, 'v1', { checkin_at: '2026-12-23T09:00:00Z' }, id)
  const first = server(visit(), send(q)[0] as UpdateOp)
  changeVisit(q, 'v1', { checkout_at: '2026-12-23T09:30:00Z' }, id)
  assert.equal(q.ops.length, 2)
  // Both go together now; the server knows the first one already.
  const batch = send(q)
  const second = server(first.row, batch[1] as UpdateOp)
  assert.deepEqual(second.res.conflicts, [], 'the base of the second holds what the first one changed')
  assert.equal(second.row.status, 'done')
  applyResults(q, batch, [{ op_id: batch[0].op_id, ok: true, duplicate: true }, second.res])
  assert.equal(q.ops.length, 0)
  assert.equal(q.pack!.visits[0].checkout_at, '2026-12-23T09:30:00Z')
  assert.equal(q.pack!.base.v1.status, 'done')
})

test('a refused change is taken back on the screen and said; a passing error keeps it', () => {
  const { q, id } = setup(visit({ status: 'done', notes: 'old' }))
  changeVisit(q, 'v1', { status: 'planned' }, id)
  let batch = send(q)
  assert.equal(applyResults(q, batch, [{ op_id: batch[0].op_id, ok: false, code: 'retry' }]), 0)
  assert.equal(q.ops.length, 1)
  changeVisit(q, 'v1', { notes: 'new' }, id)
  batch = [batch[0]]
  applyResults(q, batch, [{ op_id: batch[0].op_id, ok: false, code: 'invalid_move', error: 'Not allowed' }])
  assert.equal(q.pack!.visits[0].status, 'done')
  assert.equal(q.pack!.visits[0].notes, 'new')
  assert.equal((q.ops[0] as UpdateOp).base.status, 'done')
  assert.deepEqual(q.messages, ['refused:Not allowed'])
  // Refused in an earlier try whose answer was lost.
  const again = send(q)
  applyResults(q, again, [{ op_id: again[0].op_id, ok: true, duplicate: true, failed: 'invalid_notes' }])
  assert.equal(q.pack!.visits[0].notes, 'old')
  assert.equal(q.messages[1], 'refused:invalid_notes')
})

test('a new download shows every waiting change on top, in order', () => {
  const { q, id } = setup()
  changeVisit(q, 'v1', { outcome: 'order' }, id); send(q)
  changeVisit(q, 'v1', { outcome: 'follow_up' }, id)
  assert.equal(withWaiting(q, [visit({ purpose: 'office' })])[0].outcome, 'follow_up')
  putPack(q, { date: 'd', visits: [visit({ purpose: 'office' })], contacts: [], generated_at: 'y' })
  assert.equal(q.pack!.visits[0].purpose, 'office')
  assert.equal(q.pack!.visits[0].outcome, 'follow_up')
  assert.equal(q.pack!.base.v1.outcome, null)
})

test('one store per person and account; photos are dropped only when they can never be accepted', () => {
  assert.equal(storeKey(null), null)
  assert.notEqual(storeKey({ id: 'a' }), storeKey({ id: 'a', sub_account_of: 'client' }))
  assert.deepEqual([400, 404, 413, 422].map(photoRefused), [true, true, true, true])
  assert.deepEqual([401, 403, 409, 429, 500, 0].map(photoRefused), [false, false, false, false, false, false])
})
