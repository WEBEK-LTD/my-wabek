import test from 'node:test'
import assert from 'node:assert/strict'
import { addBusinessMinutes, breachKind, computeDueDates, parseBusinessHours, slaState, reassessSla, DEFAULT_BUSINESS_HOURS } from '@/lib/crm-support/sla'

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

test('parseBusinessHours rejects bad input and keeps hours that end after midnight', () => {
  assert.equal(parseBusinessHours({ days: [] }), null)
  const h = parseBusinessHours({ timezone: 'Nope/Zone', days: [{ open: true, start: '18:00', end: '09:00' }, { open: true, start: '16:00', end: '24:00' }, { open: false, start: '16:00', end: '00:00' }, ...Array(4).fill({ open: true, start: 'x' })] })!
  assert.equal(h.timezone, 'UTC')
  assert.deepEqual(h.days.slice(0, 4), [
    { open: true, start: '18:00', end: '09:00' }, { open: true, start: '16:00', end: '00:00' }, { open: false, start: '16:00', end: '00:00' }, { open: true, start: '09:00', end: '17:00' },
  ])
})

test('hours that run past midnight count on both days, once', () => {
  const closed = { open: false, start: '09:00', end: '17:00' }
  const at = (days: Record<number, [string, string]>, timezone = 'UTC') => ({ timezone, days: [0, 1, 2, 3, 4, 5, 6].map(i => (days[i] ? { open: true, start: days[i][0], end: days[i][1] } : closed)) })
  // 2026-12-14 is a Monday.
  const evening = at({ 1: ['16:00', '00:00'] })
  assert.equal(addBusinessMinutes(new Date('2026-12-14T23:30:00Z'), 30, evening).toISOString(), '2026-12-15T00:00:00.000Z')
  assert.equal(addBusinessMinutes(new Date('2026-12-14T23:30:00Z'), 60, evening).toISOString(), '2026-12-21T16:30:00.000Z')
  const night = at({ 1: ['22:00', '06:00'] })
  assert.equal(addBusinessMinutes(new Date('2026-12-15T05:30:00Z'), 20, night).toISOString(), '2026-12-15T05:50:00.000Z') // Tuesday morning is still Monday's night
  assert.equal(addBusinessMinutes(new Date('2026-12-15T05:30:00Z'), 60, night).toISOString(), '2026-12-21T22:30:00.000Z')
  assert.equal(addBusinessMinutes(new Date('2026-12-15T02:30:00Z'), 60, at({ 1: ['22:00', '06:00'] }, 'Asia/Riyadh')).toISOString(), '2026-12-21T19:30:00.000Z') // 05:30 local
  // Monday's night overlaps Tuesday's day: 05:00–06:00 counts once.
  assert.equal(addBusinessMinutes(new Date('2026-12-15T04:00:00Z'), 180, at({ 1: ['22:00', '06:00'], 2: ['05:00', '12:00'] })).toISOString(), '2026-12-15T07:00:00.000Z')
  // The whole week round the clock is wall-clock time.
  const always = at(Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(i => [i, ['00:00', '00:00']])))
  assert.equal(addBusinessMinutes(new Date('2026-12-14T10:00:00Z'), 3000, always).toISOString(), '2026-12-16T12:00:00.000Z')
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

test('a first response that was escalated does not hide the missed resolution', () => {
  const t = { status: 'open', first_response_due_at: '2026-12-14T10:00:00Z', resolution_due_at: '2026-12-14T17:00:00Z', escalation_level: 1 }
  assert.equal(breachKind(t, new Date('2026-12-14T16:00:00Z')), null)
  assert.equal(breachKind(t, new Date('2026-12-14T17:01:00Z')), 'resolution')
})

test('new due times decide anew whether a ticket is late; only a sweep escalates further', () => {
  const now = new Date('2026-12-14T12:00:00Z')
  const late = '2026-12-14T10:00:00Z', later = '2026-12-16T10:00:00Z'
  const t = { status: 'open', first_response_at: '2026-12-14T09:00:00Z', first_response_due_at: late, resolution_due_at: later, escalation_level: 2 }
  assert.deepEqual(reassessSla(t, now), { sla_breached: false, escalation_level: 0 })
  assert.deepEqual(reassessSla({ ...t, first_response_at: null }, now), { sla_breached: true, escalation_level: 1 })
  assert.deepEqual(reassessSla({ ...t, first_response_at: '2026-12-14T11:00:00Z' }, now), { sla_breached: true, escalation_level: 1 }) // the answer was late
  assert.deepEqual(reassessSla({ ...t, resolution_due_at: late, escalation_level: 0 }, now), { sla_breached: false, escalation_level: 0 }) // the sweep tells the manager
})
test('business hours without a zone use the account’s', () => {
  assert.equal(parseBusinessHours({ days: DEFAULT_BUSINESS_HOURS.days }, 'Asia/Riyadh')!.timezone, 'Asia/Riyadh')
  assert.equal(parseBusinessHours({ timezone: 'UTC', days: DEFAULT_BUSINESS_HOURS.days }, 'Asia/Riyadh')!.timezone, 'UTC')
})
