// Booking rules without a database: breaks, working hours, reminders, amounts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dueReminders, foldWord, hoursProblems, isFree, keywordOf, matchesKeyword, nextRange, riskLevel, splitKeywords, withBreaks } from '../../lib/appointments/core'
import { fromStripeAmount, toStripeAmount } from '../../lib/stripe-amount'
import { linkMinutes } from '../../lib/appointments/payments'
import { isCurrencyCode } from '../../lib/currencies'

const at = (h: number, m = 0) => Date.UTC(2026, 11, 14, h, m)

test('amounts for Stripe: two decimals, none, three', () => {
  assert.equal(toStripeAmount(10.5, 'USD'), 1050)
  assert.equal(toStripeAmount(1500, 'JPY'), 1500)
  assert.equal(toStripeAmount(5.125, 'KWD'), 5130) // Stripe wants the last digit to be 0
  assert.equal(fromStripeAmount(5130, 'KWD'), 5.13)
  assert.equal(fromStripeAmount(1050, 'usd'), 10.5)
})

test('breaks between two appointments count once for each side, and staff may ignore them', () => {
  const service = { buffer_before_min: 0, buffer_after_min: 15 }
  const busy = [withBreaks({ start: at(10), end: at(11) }, service)]
  assert.equal(isFree({ start: at(11), end: at(12) }, service, busy), false)
  assert.equal(isFree({ start: at(11, 15), end: at(12, 15) }, service, busy), true)
  assert.equal(isFree({ start: at(11), end: at(12) }, service, busy, false), true)
  assert.equal(isFree({ start: at(10, 30), end: at(11, 30) }, service, busy, false), false)
  // Its own break before the next one.
  assert.equal(isFree({ start: at(9), end: at(10) }, service, busy), false)
})

test('working hours: what is wrong and where; what to propose next', () => {
  assert.deepEqual(hoursProblems({ mon: [{ start: '09:00', end: '12:00' }, { start: '11:00', end: '14:00' }], tue: [{ start: '09:00', end: '09:00' }] }),
    [{ day: 'mon', index: 1, problem: 'overlap' }, { day: 'tue', index: 0, problem: 'time' }])
  assert.deepEqual(hoursProblems({ mon: [{ start: '14:00', end: '18:00' }, { start: '09:00', end: '12:00' }], fri: [{ start: '20:00', end: '02:00' }] }), [])
  assert.deepEqual(nextRange([]), { start: '09:00', end: '17:00' })
  assert.deepEqual(nextRange([{ start: '09:00', end: '17:00' }]), { start: '18:00', end: '22:00' })
  assert.equal(nextRange([{ start: '18:00', end: '02:00' }]), null)
  // Every proposal is itself valid.
  let day = [{ start: '09:00', end: '12:00' }]
  for (let n = nextRange(day); n; n = nextRange(day)) { day = [...day, n]; assert.deepEqual(hoursProblems({ mon: day }), []) }
})

test('reminders: all overdue ones are due together; a short notice skips the long one', () => {
  const H = 3600_000
  assert.deepEqual(dueReminders({ startsAt: 100 * H, createdAt: 0, offsets: [1440, 120], sent: [], now: 99 * H }), [120, 1440])
  assert.deepEqual(dueReminders({ startsAt: 100 * H, createdAt: 97 * H, offsets: [1440, 120], sent: [], now: 99 * H }), [120])
})

test('words: Turkish capitals, keywords typed with an Arabic comma, the business threshold', () => {
  assert.equal(foldWord('İPTAL'), 'iptal')
  assert.equal(keywordOf('İPTAL'), 'cancel')
  assert.deepEqual(splitKeywords('حجز، موعد, Book'), ['حجز', 'موعد', 'book'])
  assert.equal(matchesKeyword('BOOK', splitKeywords(['book، حجز'])), true)
  assert.equal(riskLevel(50, 45), 'high')
  assert.equal(riskLevel(50), 'medium')
})

test('a payment link lives between 30 minutes and a day', () => {
  assert.equal(linkMinutes(5), 30)
  assert.equal(linkMinutes(5000), 1440)
})

test('currency codes', () => {
  assert.equal(isCurrencyCode('EGP'), true)
  assert.equal(isCurrencyCode('ZZZ'), false)
  assert.equal(isCurrencyCode('egp'), false)
})
