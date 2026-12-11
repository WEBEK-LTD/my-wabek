import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countryOfPhone, marketOfPhone } from '../../lib/number-health/countries'
import { sendWindow, DEFAULT_RULES, inWindow, hijri, isRamadan, upcomingOccasions, sanitizeRules } from '../../lib/number-health/send-window'

test('phone → country / market', () => {
  assert.deepEqual(countryOfPhone('+966 50 123 4567')?.iso2, 'SA')
  assert.equal(countryOfPhone('971501234567')?.tz, 'Asia/Dubai')
  assert.equal(marketOfPhone('14155550123'), 'NORTH_AMERICA')
  assert.equal(marketOfPhone('212612345678'), 'REST_OF_AFRICA')
  assert.equal(marketOfPhone('905321234567'), 'TR')
  assert.equal(marketOfPhone('97433123456'), 'REST_OF_MIDDLE_EAST')
  assert.equal(marketOfPhone('77012345678'), 'REST_OF_CEE')
  assert.equal(countryOfPhone('123'), null)
  assert.equal(marketOfPhone('999999999'), 'OTHER')
})

test('windows wrap midnight', () => {
  assert.equal(inWindow(22 * 60, 21 * 60, 9 * 60), true)
  assert.equal(inWindow(8 * 60, 21 * 60, 9 * 60), true)
  assert.equal(inWindow(12 * 60, 21 * 60, 9 * 60), false)
  assert.equal(inWindow(12 * 60, 9 * 60, 9 * 60), false)
})

test('quiet hours by recipient time zone', () => {
  const rules = { ...DEFAULT_RULES, ramadan_mode: 'off' as const }
  // 20:00 UTC = 23:00 Riyadh (quiet) but 15:00 New York (fine).
  const at = new Date('2026-06-10T20:00:00Z')
  const sa = sendWindow(rules, '966501234567', at)
  assert.equal(sa.ok, false)
  assert.equal(sa.reason, 'quiet_hours')
  assert.equal(sa.notBefore?.toISOString(), '2026-06-11T06:00:00.000Z') // 09:00 Riyadh
  assert.equal(sendWindow(rules, '14155550123', at).ok, true)
  // Weekend day (Friday in Riyadh)
  const fri = sendWindow({ ...rules, quiet_weekend_days: [5] }, '966501234567', new Date('2026-06-12T09:00:00Z'))
  assert.equal(fri.reason, 'weekend')
  assert.equal(fri.notBefore?.toISOString(), '2026-06-13T06:00:00.000Z') // Saturday 09:00 Riyadh (after the night's quiet hours)
})

test('ramadan mode and hijri', () => {
  // 1 Ramadan 1447 ≈ 18 Feb 2026 (Umm al-Qura)
  assert.equal(hijri(new Date('2026-02-20T12:00:00Z')).m, 9)
  assert.equal(isRamadan(new Date('2026-02-25T12:00:00Z'), 'Asia/Riyadh'), true)
  assert.equal(isRamadan(new Date('2026-06-25T12:00:00Z'), 'Asia/Riyadh'), false)
  const rules = sanitizeRules({ ramadan_mode: 'auto', ramadan_start: '20:30', ramadan_end: '01:00' })
  const noon = sendWindow(rules, '966501234567', new Date('2026-02-25T09:00:00Z')) // 12:00 Riyadh
  assert.equal(noon.ok, false)
  assert.equal(noon.reason, 'ramadan')
  assert.equal(noon.notBefore?.toISOString(), '2026-02-25T17:30:00.000Z') // 20:30 Riyadh
  assert.equal(sendWindow(rules, '966501234567', new Date('2026-02-25T19:00:00Z')).ok, true) // 22:00 Riyadh
  // Not a Ramadan country → normal quiet hours
  assert.equal(sendWindow(rules, '14155550123', new Date('2026-02-25T17:00:00Z')).ok, true)
})

test('seasonal occasions', () => {
  const occ = upcomingOccasions(new Date('2026-01-01T00:00:00Z'), 365)
  const ids = occ.map(o => o.id)
  for (const id of ['ramadan_start', 'eid_al_fitr', 'eid_al_adha', 'saudi_national_day', 'uae_national_day', 'black_friday']) assert.ok(ids.includes(id as never), id)
  assert.equal(occ.find(o => o.id === 'black_friday')?.date, '2026-11-27')
  const fitr = occ.find(o => o.id === 'eid_al_fitr')!
  assert.ok(fitr.date >= '2026-03-18' && fitr.date <= '2026-03-21', fitr.date)
  for (let i = 1; i < occ.length; i++) assert.ok(occ[i].date >= occ[i - 1].date)
})

test('rules sanitize', () => {
  const r = sanitizeRules({ quiet_start: '25:00', quiet_weekend_days: [5, 5, 9, 0], ramadan_scope: 'x' as never, default_tz: 'Nowhere/City' })
  assert.equal(r.quiet_start, '21:00')
  assert.deepEqual(r.quiet_weekend_days, [0, 5])
  assert.equal(r.ramadan_scope, 'muslim_countries')
  assert.equal(r.default_tz, 'UTC')
})
