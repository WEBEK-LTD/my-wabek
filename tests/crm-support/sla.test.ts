import test from 'node:test'
import assert from 'node:assert/strict'
import { addBusinessMinutes, breachKind, computeDueDates, parseBusinessHours, slaState, DEFAULT_BUSINESS_HOURS } from '@/lib/crm-support/sla'

const hours = parseBusinessHours({ timezone: 'UTC', days: DEFAULT_BUSINESS_HOURS.days })!

test('24/7 clock adds wall minutes', () => {
  const start = new Date('2026-12-11T16:30:00Z') // Friday
  assert.equal(addBusinessMinutes(start, 90, null).toISOString(), '2026-12-11T18:00:00.000Z')
})

test('business hours skip the night and the weekend', () => {
  const fri = new Date('2026-12-11T16:30:00Z') // Fri 16:30, closes 17:00
  // 30 min Friday + 60 min Monday from 09:00
  assert.equal(addBusinessMinutes(fri, 90, hours).toISOString(), '2026-12-14T10:00:00.000Z')
})

test('a start before opening begins at opening time', () => {
  const early = new Date('2026-12-14T06:00:00Z') // Monday
  assert.equal(addBusinessMinutes(early, 30, hours).toISOString(), '2026-12-14T09:30:00.000Z')
})

test('time zone is respected (Riyadh = UTC+3)', () => {
  const h = parseBusinessHours({ timezone: 'Asia/Riyadh', days: DEFAULT_BUSINESS_HOURS.days })!
  const start = new Date('2026-12-14T05:00:00Z') // 08:00 Riyadh Monday
  assert.equal(addBusinessMinutes(start, 60, h).toISOString(), '2026-12-14T07:00:00.000Z') // 10:00 local
})

test('no open day falls back to wall clock', () => {
  const h = parseBusinessHours({ timezone: 'UTC', days: Array(7).fill({ open: false, start: '09:00', end: '17:00' }) })!
  const s = new Date('2026-12-14T06:00:00Z')
  assert.equal(addBusinessMinutes(s, 60, h).toISOString(), '2026-12-14T07:00:00.000Z')
})

test('parseBusinessHours rejects bad input and closes inverted days', () => {
  assert.equal(parseBusinessHours({ days: [] }), null)
  const h = parseBusinessHours({ timezone: 'Nope/Zone', days: Array(7).fill({ open: true, start: '18:00', end: '09:00' }) })!
  assert.equal(h.timezone, 'UTC')
  assert.equal(h.days.every(d => !d.open), true)
})

test('due dates and breach detection', () => {
  const created = new Date('2026-12-14T09:00:00Z')
  const due = computeDueDates(created, { priority: 'high', first_response_minutes: 60, resolution_minutes: 480, business_hours: true }, hours)
  assert.equal(due.first_response_due_at, '2026-12-14T10:00:00.000Z')
  assert.equal(due.resolution_due_at, '2026-12-14T17:00:00.000Z')
  const t = { status: 'open', created_at: created.toISOString(), ...due }
  assert.equal(breachKind(t, new Date('2026-12-14T09:59:00Z')), null)
  assert.equal(breachKind(t, new Date('2026-12-14T10:01:00Z')), 'first_response')
  assert.equal(breachKind({ ...t, first_response_at: '2026-12-14T09:10:00Z' }, new Date('2026-12-14T12:00:00Z')), null)
  assert.equal(breachKind({ ...t, first_response_at: '2026-12-14T09:10:00Z' }, new Date('2026-12-14T17:01:00Z')), 'resolution')
  assert.equal(breachKind({ ...t, status: 'resolved' }, new Date('2026-12-15T00:00:00Z')), null)
})

test('sla state: ok → at risk → breached, met when resolved in time', () => {
  const t = { status: 'open', created_at: '2026-12-14T09:00:00Z', first_response_due_at: '2026-12-14T10:00:00Z', resolution_due_at: null }
  assert.equal(slaState(t, new Date('2026-12-14T09:10:00Z')).state, 'ok')
  assert.equal(slaState(t, new Date('2026-12-14T09:50:00Z')).state, 'at_risk')
  assert.equal(slaState(t, new Date('2026-12-14T10:05:00Z')).state, 'breached')
  const r = { status: 'resolved', created_at: t.created_at, first_response_at: '2026-12-14T09:05:00Z', resolution_due_at: '2026-12-14T17:00:00Z', resolved_at: '2026-12-14T12:00:00Z' }
  assert.equal(slaState(r).state, 'met')
})
