// Days of the log filters are the reader's days, not London's.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseFilters } from '../../lib/message-logs/query'

const now = Date.parse('2026-12-23T12:00:00Z')

test('a day starts and ends at midnight of the time zone asked for', () => {
  const cairo = parseFilters({ from: '2026-12-22', to: '2026-12-22' }, now, 'Africa/Cairo')
  assert.deepEqual([cairo.from, cairo.to], ['2026-12-21T22:00:00.000Z', '2026-12-22T21:59:59.999Z'])
  const ny = parseFilters({ from: '2026-12-22', to: '2026-12-22' }, now, 'America/New_York')
  assert.deepEqual([ny.from, ny.to], ['2026-12-22T05:00:00.000Z', '2026-12-23T04:59:59.999Z'])
  assert.equal(parseFilters({ from: '2026-12-22', to: '2026-12-22' }, now).from, '2026-12-22T00:00:00.000Z')
})

test('full times stay as they are (the phone app sends its own days)', () => {
  const f = parseFilters({ from: '2026-12-20T21:00:00.000Z', to: '2026-12-21T20:59:59.999Z' }, now, 'Asia/Tokyo')
  assert.deepEqual([f.from, f.to], ['2026-12-20T21:00:00.000Z', '2026-12-21T20:59:59.999Z'])
})

test('92 days fit across a change of the clocks, more are cut', () => {
  const f = parseFilters({ from: '2026-09-23', to: '2026-12-23' }, now, 'America/New_York') // 92 days, one of 25 hours
  assert.equal(f.from, '2026-09-23T04:00:00.000Z')
  const cut = parseFilters({ from: '2026-01-01', to: '2026-12-22' }, now, 'UTC')
  assert.equal(Math.round((Date.parse(cut.to) - Date.parse(cut.from)) / 86400_000), 92)
})
