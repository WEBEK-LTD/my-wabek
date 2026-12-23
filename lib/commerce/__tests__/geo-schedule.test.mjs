import { test } from 'node:test'
import assert from 'node:assert/strict'
import { haversineKm, pointInPolygon, matchZone, zoneFee, normalizeCity, parsePolygon, readLatLng } from '../geo'
import { addInterval, installmentDueDates, installmentReminder, subscriptionAction, reminderOpen, resumeDate, nextCycle, daysBetween } from '../schedule'
import { canTransition, detectLang, renderText, statusText } from '../status'

const CAIRO = { lat: 30.0444, lng: 31.2357 }
const GIZA = { lat: 30.0131, lng: 31.2089 }

test('haversine Cairo → Giza ≈ 4.3 km', () => {
  const d = haversineKm(CAIRO, GIZA)
  assert.ok(d > 3.8 && d < 4.8, String(d))
})

test('point in polygon', () => {
  const square = parsePolygon([[0, 0], [0, 10], [10, 10], [10, 0]])
  assert.ok(square)
  assert.equal(pointInPolygon({ lat: 5, lng: 5 }, square), true)
  assert.equal(pointInPolygon({ lat: 15, lng: 5 }, square), false)
  assert.equal(parsePolygon([[0, 0], [1, 1]]), null)
  assert.equal(parsePolygon([[0, 0], [1, 1], [200, 0]]), null)
})

test('city names match across spelling variants', () => {
  assert.equal(normalizeCity('Al-Riyāḍ'), normalizeCity('riyad'))
  assert.equal(normalizeCity('الرياض'), normalizeCity('رياض'))
  assert.equal(normalizeCity('İstanbul'), normalizeCity('istanbul'))
})

test('zones: first match by sort order, radius uses the store when no centre', () => {
  const zones = [
    { id: 'far', kind: 'radius', radius_km: 50, sort_order: 2, fee: 60 },
    { id: 'near', kind: 'radius', radius_km: 5, sort_order: 1, fee: 20 },
    { id: 'alex', kind: 'city', cities: ['Alexandria', 'الإسكندرية'], sort_order: 0, fee: 80 },
    { id: 'off', kind: 'radius', radius_km: 1000, sort_order: -1, is_active: false },
  ]
  assert.equal(matchZone(zones, GIZA, CAIRO)?.id, 'near')
  assert.equal(matchZone(zones, { lat: 30.3, lng: 31.5 }, CAIRO)?.id, 'far')
  assert.equal(matchZone(zones, { city: 'الاسكندرية' }, CAIRO)?.id, 'alex')
  assert.equal(matchZone(zones, { text: '12 Fouad St, Alexandria' }, CAIRO)?.id, 'alex')
  assert.equal(matchZone(zones, { lat: 25, lng: 45 }, CAIRO), null)
})

test('zone fee: free over threshold, minimum order flag', () => {
  const z = { id: 'z', kind: 'city', fee: 30, free_over: 500, min_order: 100 }
  assert.deepEqual(zoneFee(z, 50), { fee: 30, freeDelivery: false, belowMinimum: true })
  assert.deepEqual(zoneFee(z, 600), { fee: 0, freeDelivery: true, belowMinimum: false })
})

test('month intervals clamp to month end', () => {
  assert.equal(addInterval('2026-01-31', 'month', 1), '2026-02-28')
  assert.equal(addInterval('2028-01-31', 'month', 1), '2028-02-29')
  assert.equal(addInterval('2026-12-15', 'week', 2), '2026-12-29')
  assert.deepEqual(installmentDueDates('2026-12-10', 3), ['2026-12-10', '2027-01-10', '2027-02-10'])
})

test('installment reminders: once before, then overdue every N days', () => {
  const inst = { status: 'due', due_date: '2026-12-20', last_reminder_at: null, reminder_count: 0 }
  assert.equal(installmentReminder(inst, '2026-12-15', 2, 3), null)
  assert.equal(installmentReminder(inst, '2026-12-18', 2, 3), 'due')
  assert.equal(installmentReminder({ ...inst, last_reminder_at: '2026-12-18T09:00:00Z', reminder_count: 1 }, '2026-12-19', 2, 3), null)
  assert.equal(installmentReminder({ ...inst, last_reminder_at: '2026-12-18T09:00:00Z', reminder_count: 1 }, '2026-12-21', 2, 3), 'overdue')
  assert.equal(installmentReminder({ ...inst, last_reminder_at: '2026-12-21T09:00:00Z', reminder_count: 2 }, '2026-12-22', 2, 3), null)
  assert.equal(installmentReminder({ ...inst, last_reminder_at: '2026-12-21T09:00:00Z', reminder_count: 2 }, '2026-12-24', 2, 3), 'overdue')
  assert.equal(installmentReminder({ ...inst, status: 'paid' }, '2026-12-24', 2, 3), null)
})

test('recurring orders: remind before the cycle once, run on the day, skip missed cycles', () => {
  const sub = { status: 'active', next_run_on: '2026-12-12', remind_days_before: 2, last_reminded_for: null }
  assert.equal(subscriptionAction(sub, '2026-12-09'), null)
  assert.equal(subscriptionAction(sub, '2026-12-10'), 'remind')
  assert.equal(subscriptionAction({ ...sub, last_reminded_for: '2026-12-12' }, '2026-12-11'), null)
  assert.equal(subscriptionAction(sub, '2026-12-12'), 'run')
  assert.equal(subscriptionAction({ ...sub, status: 'paused' }, '2026-12-12'), null)
  assert.equal(nextCycle('2026-10-01', 'month', 1, '2026-12-10'), '2027-01-01')
  assert.equal(daysBetween('2026-12-10', '2027-01-01'), 22)
})

test('a reminder can be answered for 7 days, and always until its delivery', () => {
  const sub = { status: 'active', next_run_on: '2026-12-12', remind_days_before: 2, last_reminded_for: '2026-12-12' }
  assert.equal(reminderOpen(sub, '2026-12-10'), true)
  assert.equal(reminderOpen(sub, '2026-12-17'), true)
  assert.equal(reminderOpen(sub, '2026-12-18'), false)
  assert.equal(reminderOpen({ ...sub, remind_days_before: 10 }, '2026-12-12'), true)
  assert.equal(reminderOpen({ ...sub, remind_days_before: 10 }, '2026-12-13'), false)
  assert.equal(reminderOpen({ ...sub, last_reminded_for: null }, '2026-12-10'), false)
})

test('status transitions', () => {
  assert.equal(canTransition('new', 'confirmed'), true)
  assert.equal(canTransition('delivered', 'paid'), false)
  assert.equal(canTransition('cancelled', 'new'), false)
  assert.equal(canTransition('paid', 'paid'), false)
})

test('language detection and text rendering', () => {
  assert.equal(detectLang('أريد هذا المنتج'), 'ar')
  assert.equal(detectLang('Siparişim nerede?'), 'tr')
  assert.equal(detectLang('hello'), 'en')
  assert.equal(renderText('Hi {name}, order #{number} {tracking}', { name: 'Sara', number: 12 }), 'Hi Sara, order #12')
  assert.match(statusText('shipped', 'ar', null), /في الطريق/)
  assert.equal(statusText('paid', 'en', { text: { en: 'Paid {number}' } }), 'Paid {number}')
})

test('a location needs both numbers, and says which one is wrong', () => {
  assert.deepEqual(readLatLng('', null), { lat: null, lng: null })
  assert.deepEqual(readLatLng('30.1', '31.2'), { lat: 30.1, lng: 31.2 })
  assert.equal(readLatLng('30.1', '').wrong, 'lng')
  assert.equal(readLatLng('', '31.2').wrong, 'lat')
  assert.equal(readLatLng('91', '31').wrong, 'lat')
  assert.equal(readLatLng('30', 'x').wrong, 'lng')
})

test('a recurring order that starts again goes on tomorrow when its date has passed', () => {
  assert.equal(resumeDate('2026-01-01', '2026-01-31'), '2026-02-01')
  assert.equal(resumeDate('2026-01-31', '2026-01-31'), '2026-01-31')
  assert.equal(resumeDate('2026-03-01', '2026-01-31'), '2026-03-01')
})
