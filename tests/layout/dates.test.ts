// A day without a time is the same day in every time zone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDate } from '@/lib/i18n-local'

test('2026-12-22 is the 22nd, west and east of Greenwich', () => {
  const zone = process.env.TZ
  try {
    for (const tz of ['America/New_York', 'Africa/Cairo', 'Pacific/Auckland']) {
      process.env.TZ = tz
      assert.deepEqual([toDate('2026-12-22').getMonth(), toDate('2026-12-22').getDate()], [11, 22], tz)
      assert.equal(toDate('2026-12-22T23:30:00Z').getTime(), Date.UTC(2026, 11, 22, 23, 30))
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone }
})
