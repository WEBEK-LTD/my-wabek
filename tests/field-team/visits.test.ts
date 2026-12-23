import test from 'node:test'
import assert from 'node:assert/strict'
import { canMove, emptyVisit, matchesLastVisit, mergeVisit, nextStatuses, plausibleTime, visitState, type VisitState } from '@/lib/field-team/core/visits'

const base: VisitState = { ...emptyVisit(), planned_date: '2026-12-11', notes: 'Bring samples' }

test('only the phone changed a field → phone wins', () => {
  const local = { ...base, checkin_at: '2026-12-11T09:00:00.000Z', checkin_lat: 24.7, checkin_lng: 46.6 }
  const { merged, conflicts } = mergeVisit(base, local, base)
  assert.deepEqual(conflicts, [])
  assert.equal(merged.checkin_at, local.checkin_at)
  assert.equal(merged.status, 'in_progress') // a check-in starts the visit
})

test('only the server changed a field → server kept', () => {
  const server = { ...base, purpose: 'Renewal', route_position: 3 }
  const local = { ...base, notes: 'Bring samples\nCustomer asked for a quote' }
  const { merged, conflicts } = mergeVisit(base, local, server)
  assert.deepEqual(conflicts, [])
  assert.equal(merged.purpose, 'Renewal')
  assert.equal(merged.notes, local.notes)
})

test('both changed: status furthest wins, notes kept from both, photos united', () => {
  const server = { ...base, status: 'skipped' as const, notes: 'Bring samples\nOffice: call first', photos: [{ path: 'a.jpg', taken_at: null }] }
  const local = { ...base, status: 'done' as const, notes: 'Bring samples\nMet the buyer', photos: [{ path: 'b.jpg', taken_at: null }], checkout_at: '2026-12-11T10:00:00.000Z' }
  const { merged, conflicts } = mergeVisit(base, local, server)
  assert.deepEqual(conflicts.sort(), ['notes', 'photos', 'status'])
  assert.equal(merged.status, 'done')
  assert.equal(merged.notes, 'Bring samples\nOffice: call first\n\nMet the buyer')
  assert.deepEqual(merged.photos.map(p => p.path), ['a.jpg', 'b.jpg'])
})

test('check-in conflict keeps the earlier one, check-out the later one', () => {
  const server = { ...base, checkin_at: '2026-12-11T09:10:00.000Z', checkin_lat: 1, checkin_lng: 1, checkout_at: '2026-12-11T09:40:00.000Z', checkout_lat: 1, checkout_lng: 1, status: 'done' as const }
  const local = { ...base, checkin_at: '2026-12-11T09:05:00.000Z', checkin_lat: 2, checkin_lng: 2, checkout_at: '2026-12-11T09:50:00.000Z', checkout_lat: 3, checkout_lng: 3, status: 'done' as const }
  const { merged } = mergeVisit(base, local, server)
  assert.equal(merged.checkin_at, local.checkin_at)
  assert.equal(merged.checkin_lat, 2)
  assert.equal(merged.checkout_at, local.checkout_at)
  assert.equal(merged.checkout_lat, 3)
})

test('same edit on both sides is not a conflict', () => {
  const both = { ...base, outcome: 'order' as const }
  assert.deepEqual(mergeVisit(base, both, both).conflicts, [])
})

test('status moves', () => {
  assert.equal(canMove('planned', 'in_progress'), true)
  assert.equal(canMove('done', 'planned'), false)
  assert.equal(canMove('skipped', 'done'), false)
  assert.equal(canMove('skipped', 'planned'), true)
  assert.deepEqual(nextStatuses({ status: 'done', checkin_at: null }, false), ['done'])
  assert.deepEqual(nextStatuses({ status: 'done', checkin_at: null }, true), ['planned', 'in_progress', 'done'])
  assert.deepEqual(nextStatuses({ status: 'skipped', checkin_at: '2026-01-01T09:00:00Z' }, false), ['planned', 'in_progress', 'skipped'])
  assert.deepEqual(nextStatuses({ status: 'cancelled', checkin_at: null }, true), ['planned', 'cancelled'])
})

test('visitState sanitises input', () => {
  const v = visitState({ status: 'weird', planned_date: '2026-13-45', notes: '  hi  ', checkin_lat: 200, photos: [{ path: 'x.jpg' }, { nope: 1 }], outcome: 'order' })
  assert.equal(v.status, 'planned')
  assert.equal(v.planned_date, null)
  assert.equal(v.notes, 'hi')
  assert.equal(v.checkin_lat, null)
  assert.deepEqual(v.photos, [{ path: 'x.jpg', taken_at: null }])
  assert.equal(v.outcome, 'order')
})

test('plausible check-in times and last-visit filter', () => {
  const now = new Date('2026-12-11T12:00:00Z')
  assert.equal(plausibleTime('2026-12-11T12:03:00Z', now), true)
  assert.equal(plausibleTime('2026-12-11T13:00:00Z', now), false)
  assert.equal(plausibleTime('2026-11-01T12:00:00Z', now), false)
  assert.equal(matchesLastVisit(null, 'never', now), true)
  assert.equal(matchesLastVisit('2026-12-01T00:00:00Z', 'never', now), false)
  assert.equal(matchesLastVisit('2026-12-01T00:00:00Z', '30', now), false)
  assert.equal(matchesLastVisit('2026-10-01T00:00:00Z', '30', now), true)
  assert.equal(matchesLastVisit(null, '90', now), true)
})
