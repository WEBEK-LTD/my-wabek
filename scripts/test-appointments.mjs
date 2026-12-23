// Unit tests for the CRM scheduling logic (lib/appointments/core.ts).
// Run: node --experimental-strip-types --test scripts/test-appointments.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeSlots, wallToUtc, dateKeyIn, weekdayOf, addDays, sanitizeWorkingHours, withinWorkingHours,
  noShowRisk, riskLevel, dueReminders, depositFor, parseChoice, keywordOf, matchesKeyword, queueStats,
  ticketLabel, cleanPhone, slugify, SLUG_RE,
} from '../lib/appointments/core.ts'

const WH = { mon: [{ start: '09:00', end: '12:00' }], tue: [{ start: '09:00', end: '10:00' }, { start: '14:00', end: '15:00' }] }
const MON = '2026-12-14' // a Monday

test('weekday / date helpers', () => {
  assert.equal(weekdayOf(MON), 'mon')
  assert.equal(addDays(MON, 1), '2026-12-15')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(dateKeyIn(Date.UTC(2026, 11, 14, 23, 30), 'Asia/Riyadh'), '2026-12-15')
})

test('wallToUtc honours time zones and DST', () => {
  assert.equal(new Date(wallToUtc(MON, 9 * 60, 'UTC')).toISOString(), '2026-12-14T09:00:00.000Z')
  assert.equal(new Date(wallToUtc(MON, 9 * 60, 'Asia/Riyadh')).toISOString(), '2026-12-14T06:00:00.000Z')
  // Summer time in Paris (+2) vs winter (+1)
  assert.equal(new Date(wallToUtc('2026-07-01', 9 * 60, 'Europe/Paris')).toISOString(), '2026-07-01T07:00:00.000Z')
  assert.equal(new Date(wallToUtc(MON, 9 * 60, 'Europe/Paris')).toISOString(), '2026-12-14T08:00:00.000Z')
})

test('computeSlots: basic grid within working hours', () => {
  const slots = computeSlots({ dateKey: MON, tz: 'UTC', workingHours: WH, durationMin: 60, intervalMin: 30, busy: [], now: 0 })
  assert.deepEqual(slots.map(s => new Date(s).toISOString().slice(11, 16)), ['09:00', '09:30', '10:00', '10:30', '11:00'])
})

test('computeSlots: busy blocks, buffers, notice, closed day', () => {
  const busy = [{ start: Date.UTC(2026, 11, 14, 10, 0), end: Date.UTC(2026, 11, 14, 10, 30) }]
  const slots = computeSlots({ dateKey: MON, tz: 'UTC', workingHours: WH, durationMin: 30, intervalMin: 30, busy, now: 0, bufferAfterMin: 15 })
  // 09:30 + 30 + 15 buffer overlaps 10:00 → excluded; 10:00 busy
  assert.deepEqual(slots.map(s => new Date(s).toISOString().slice(11, 16)), ['09:00', '10:30', '11:00', '11:30'])
  const now = Date.UTC(2026, 11, 14, 10, 10)
  const later = computeSlots({ dateKey: MON, tz: 'UTC', workingHours: WH, durationMin: 30, intervalMin: 30, busy: [], now, minNoticeMin: 60 })
  assert.equal(new Date(later[0]).toISOString().slice(11, 16), '11:30')
  assert.deepEqual(computeSlots({ dateKey: '2026-12-13', tz: 'UTC', workingHours: WH, durationMin: 30, intervalMin: 30, busy: [], now: 0 }), [])
})

test('computeSlots: split shifts and latestStart', () => {
  const slots = computeSlots({ dateKey: '2026-12-15', tz: 'UTC', workingHours: WH, durationMin: 60, intervalMin: 15, busy: [], now: 0 })
  assert.deepEqual(slots.map(s => new Date(s).toISOString().slice(11, 16)), ['09:00', '14:00'])
  const capped = computeSlots({ dateKey: MON, tz: 'UTC', workingHours: WH, durationMin: 60, intervalMin: 60, busy: [], now: 0, latestStart: Date.UTC(2026, 11, 14, 10, 0) })
  assert.equal(capped.length, 2)
})

test('sanitizeWorkingHours drops invalid and overlapping ranges', () => {
  const wh = sanitizeWorkingHours({ mon: [{ start: '13:00', end: '13:00' }, { start: '09:00', end: '12:00' }, { start: '11:00', end: '14:00' }], xyz: [], tue: 'no' })
  assert.deepEqual(wh, { mon: [{ start: '09:00', end: '12:00' }] })
  assert.ok(withinWorkingHours(Date.UTC(2026, 11, 14, 11, 0), 60, wh, 'UTC'))
  assert.ok(!withinWorkingHours(Date.UTC(2026, 11, 14, 11, 30), 60, wh, 'UTC'))
})

test('noShowRisk', () => {
  const fresh = noShowRisk({ history: { completed: 0, noShows: 0, lateCancels: 0, unconfirmedReminders: 0 }, leadHours: 24, depositPaid: false, customerConfirmed: false })
  assert.equal(riskLevel(fresh.score), 'low')
  assert.ok(fresh.reasons.includes('new_customer'))
  const bad = noShowRisk({ history: { completed: 1, noShows: 2, lateCancels: 1, unconfirmedReminders: 1 }, leadHours: 24, depositPaid: false, customerConfirmed: false })
  assert.equal(riskLevel(bad.score), 'high')
  const paid = noShowRisk({ history: { completed: 1, noShows: 2, lateCancels: 1, unconfirmedReminders: 1 }, leadHours: 24, depositPaid: true, customerConfirmed: true })
  assert.ok(paid.score < bad.score)
  const loyal = noShowRisk({ history: { completed: 5, noShows: 0, lateCancels: 0, unconfirmedReminders: 0 }, leadHours: 24, depositPaid: false, customerConfirmed: false })
  assert.equal(loyal.score, 0)
})

test('dueReminders', () => {
  const H = 3600_000
  const start = 100 * H
  // booked long before: 24h due at start-24h
  assert.deepEqual(dueReminders({ startsAt: start, createdAt: 0, offsets: [1440, 120], sent: [], now: start - 23 * H }), [1440])
  assert.deepEqual(dueReminders({ startsAt: start, createdAt: 0, offsets: [1440, 120], sent: [1440], now: start - 23 * H }), [])
  assert.deepEqual(dueReminders({ startsAt: start, createdAt: 0, offsets: [1440, 120], sent: [1440], now: start - 1 * H }), [120])
  // both overdue (cron outage): both are due, the closest first; one message covers them
  assert.deepEqual(dueReminders({ startsAt: start, createdAt: 0, offsets: [1440, 120], sent: [], now: start - 1 * H }), [120, 1440])
  // booked 3h ahead: the 24h reminder is skipped
  assert.deepEqual(dueReminders({ startsAt: start, createdAt: start - 3 * H, offsets: [1440, 120], sent: [], now: start - 2.5 * H }), [])
  assert.deepEqual(dueReminders({ startsAt: start, createdAt: start - 3 * H, offsets: [1440, 120], sent: [], now: start - 1.5 * H }), [120])
  assert.deepEqual(dueReminders({ startsAt: start, createdAt: 0, offsets: [120], sent: [], now: start + 1 }), [])
})

test('depositFor', () => {
  assert.equal(depositFor({ deposit_required: false }, { price: 100 }), 0)
  assert.equal(depositFor({ deposit_required: true, deposit_type: 'fixed', deposit_value: 20 }, { price: 100 }), 20)
  assert.equal(depositFor({ deposit_required: true, deposit_type: 'percent', deposit_value: 25 }, { price: 90 }), 22.5)
  assert.equal(depositFor({ deposit_required: true, deposit_type: 'fixed', deposit_value: 200 }, { price: 100 }), 100)
  assert.equal(depositFor({ deposit_required: false }, { price: 100, deposit_override: 15 }), 15)
  assert.equal(depositFor({ deposit_required: false, deposit_type: 'fixed', deposit_value: 10 }, { price: 50 }, { force: true }), 10)
})

test('reply parsing', () => {
  assert.equal(parseChoice('2', 3), 2)
  assert.equal(parseChoice('٣', 3), 3)
  assert.equal(parseChoice('#1', 3), 1)
  assert.equal(parseChoice('4', 3), null)
  assert.equal(parseChoice('hello', 3), null)
  assert.equal(keywordOf('YES'), 'yes')
  assert.equal(keywordOf('إلغاء'), 'cancel')
  assert.equal(keywordOf('evet'), 'yes')
  assert.equal(keywordOf('maybe'), null)
  assert.ok(matchesKeyword(' Book ', ['book', 'حجز']))
  assert.ok(matchesKeyword('حجز', ['book', 'حجز']))
  assert.ok(!matchesKeyword('I want to book', ['book']))
})

test('queueStats and labels', () => {
  const tickets = [
    { id: 'a', number: 1, status: 'done' }, { id: 'b', number: 2, status: 'called' },
    { id: 'c', number: 3, status: 'waiting' }, { id: 'd', number: 4, status: 'waiting' }, { id: 'e', number: 5, status: 'waiting' },
  ]
  assert.deepEqual(queueStats(tickets, 'e', 10), { ahead: 2, position: 3, waitMin: 20, waitingTotal: 3 })
  assert.equal(queueStats(tickets, 'b', 10).position, null)
  assert.equal(ticketLabel('A', 7), 'A-007')
  assert.equal(ticketLabel('', 12), '012')
})

test('misc', () => {
  assert.equal(cleanPhone('+966 ٥٠ 123-4567'), '966501234567')
  assert.equal(slugify('Salon Élégance & Spa'), 'salon-elegance-spa')
  assert.ok(SLUG_RE.test('salon-1'))
  assert.ok(!SLUG_RE.test('-bad'))
})

test('reserved slugs', () => {
  assert.ok(!SLUG_RE.test('manage'))
  assert.ok(SLUG_RE.test('manager'))
})

test('planGoogleSync: busy blocks, our events moved / deleted', async () => {
  const { planGoogleSync } = await import('../lib/appointments/core.ts')
  const plan = planGoogleSync([
    { id: 'a', start: { dateTime: '2026-12-14T10:00:00+03:00' }, end: { dateTime: '2026-12-14T11:00:00+03:00' } },
    { id: 'b', transparency: 'transparent', start: { dateTime: '2026-12-14T12:00:00Z' }, end: { dateTime: '2026-12-14T13:00:00Z' } },
    { id: 'c', start: { date: '2026-12-15' }, end: { date: '2026-12-16' } },
    { id: 'd', status: 'cancelled', start: { dateTime: '2026-12-14T12:00:00Z' }, end: { dateTime: '2026-12-14T13:00:00Z' } },
    { id: 'e', extendedProperties: { private: { wabek_appointment_id: 'A1' } }, start: { dateTime: '2026-12-14T15:00:00Z' }, end: { dateTime: '2026-12-14T15:30:00Z' } },
    { id: 'f', status: 'cancelled', extendedProperties: { private: { wabek_appointment_id: 'A2' } } },
  ], 'Asia/Riyadh')
  assert.deepEqual(plan.busy, [
    { start: '2026-12-14T07:00:00.000Z', end: '2026-12-14T08:00:00.000Z', external_id: 'a' },
    { start: '2026-12-14T21:00:00.000Z', end: '2026-12-15T21:00:00.000Z', external_id: 'c' },
  ])
  assert.deepEqual(plan.moved, [{ appointmentId: 'A1', eventId: 'e', start: '2026-12-14T15:00:00.000Z', end: '2026-12-14T15:30:00.000Z' }])
  assert.deepEqual(plan.deleted, [{ appointmentId: 'A2', eventId: 'f' }])
})
