import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  fmtDuration, callbackCalls, parseTier, qualityTone, pct, warmupPct, setupState, showSetupCard,
  normalizeSerial, parseWarrantyScan, cellFor, compareRows, auditQuery, daysAgo, fmtBytes, kioskState,
} from '../../mobile/src/lib/ops/logic'

test('fmtDuration', () => {
  assert.equal(fmtDuration(75), '1:15')
  assert.equal(fmtDuration(3725), '1:02:05')
  assert.equal(fmtDuration(null), '—')
  assert.equal(fmtDuration(-1), '—')
})

test('callbackCalls keeps calls with a callback task', () => {
  const rows = [{ id: 'a', callback_task_id: null }, { id: 'b', callback_task_id: 't1' }]
  assert.deepEqual(callbackCalls(rows).map(r => r.id), ['b'])
})

test('parseTier', () => {
  assert.deepEqual(parseTier('TIER_1K'), { perDay: 1000, unlimited: false })
  assert.deepEqual(parseTier('TIER_250'), { perDay: 250, unlimited: false })
  assert.deepEqual(parseTier('TIER_UNLIMITED'), { perDay: null, unlimited: true })
  assert.equal(parseTier(null), null)
  assert.equal(parseTier('weird'), null)
})

test('tones and percents', () => {
  assert.equal(qualityTone('GREEN'), 'success')
  assert.equal(qualityTone('RED'), 'danger')
  assert.equal(qualityTone(null), 'neutral')
  assert.equal(pct(1, 3), 33)
  assert.equal(pct(5, 0), null)
  assert.equal(pct(200, 100), 100)
  assert.equal(warmupPct({ days: 14, today: { day: 7 } }), 50)
  assert.equal(warmupPct(null), 0)
})

test('setupState and showSetupCard', () => {
  const list = [{ id: 'industry', done: true, skipped: false }, { id: 'number', done: false, skipped: true }, { id: 'contacts', done: false, skipped: false }]
  const s = setupState(list)
  assert.equal(s.done, 2)
  assert.equal(s.total, 3)
  assert.equal(s.pct, 67)
  assert.equal(s.next?.id, 'contacts')
  assert.equal(s.finished, false)
  const base = { migrated: true, state: { completed_at: null, dismissed_at: null }, progress: { done: 2, total: 5 } }
  assert.equal(showSetupCard(base), true)
  assert.equal(showSetupCard({ ...base, state: { completed_at: null, dismissed_at: '2026-01-01' } }), false)
  assert.equal(showSetupCard({ ...base, progress: { done: 5, total: 5 } }), false)
  assert.equal(showSetupCard({ ...base, migrated: false }), false)
  assert.equal(showSetupCard(null), false)
})

test('normalizeSerial', () => {
  assert.equal(normalizeSerial(' ab_2345 6789 x '), 'AB-2345-6789-X')
  assert.equal(normalizeSerial('١٢٣٤٥٦'), '123456')
  assert.equal(normalizeSerial('abc'), null)
  assert.equal(normalizeSerial(42), null)
})

test('parseWarrantyScan reads label URLs and plain serials', () => {
  assert.deepEqual(parseWarrantyScan('https://waabek.com/warranty/my-fridge?s=WB-23456789-K'), { serial: 'WB-23456789-K', pageSlug: 'my-fridge' })
  assert.deepEqual(parseWarrantyScan('https://waabek.com/warranty/my-fridge'), { serial: null, pageSlug: 'my-fridge' })
  assert.deepEqual(parseWarrantyScan('wb-23456789-k'), { serial: 'WB-23456789-K', pageSlug: null })
  assert.deepEqual(parseWarrantyScan('https://evil.example/other?s=AAAAAAA'), { serial: null, pageSlug: null })
})

test('cellFor and compareRows follow the web comparison rules', () => {
  const a = { allow_crm: true, max_contacts: 1000, max_instances: -1, allow_x: false, max_y: 0 }
  const b = { allow_crm: true, max_contacts: 2_000_000, max_instances: 3, allow_x: true, max_y: 0 }
  assert.deepEqual(cellFor(a, 'allow_crm'), { kind: 'yes' })
  assert.deepEqual(cellFor({ allow_crm: 'true' }, 'allow_crm'), { kind: 'no' })
  assert.deepEqual(cellFor(a, 'max_contacts'), { kind: 'number', value: 1000 })
  assert.deepEqual(cellFor(b, 'max_contacts'), { kind: 'unlimited' })
  assert.deepEqual(cellFor(a, 'max_instances'), { kind: 'unlimited' })
  assert.deepEqual(cellFor(a, 'max_missing'), { kind: 'no' })
  assert.deepEqual(cellFor({ max_contacts: '500' }, 'max_contacts'), { kind: 'number', value: 500 })
  assert.deepEqual(compareRows([a, b], ['allow_crm', 'max_contacts', 'allow_x', 'max_y', 'max_missing']), ['max_contacts', 'allow_x'])
  assert.deepEqual(compareRows([a, b], ['allow_crm', 'max_y'], true), ['allow_crm'])
})

test('auditQuery keeps valid filters only', () => {
  assert.deepEqual(auditQuery({ q: '  deal ', entity: 'deal', from: '2026-01-01', to: 'bad', page: 0 }), { limit: '30', page: '1', q: 'deal', entity_type: 'deal', from: '2026-01-01' })
  assert.deepEqual(auditQuery({ entity: 'Drop Table' }), { limit: '30', page: '1' })
})

test('daysAgo, fmtBytes, kioskState', () => {
  assert.equal(daysAgo(1, new Date(2026, 0, 1, 12)), '2025-12-31')
  assert.equal(fmtBytes(1536), '1.5 KB')
  assert.equal(fmtBytes(0), '—')
  assert.equal(fmtBytes(900), '900 B')
  assert.equal(kioskState({ is_active: false, paired: true, online: true }), 'off')
  assert.equal(kioskState({ is_active: true, paired: false, online: false }), 'unpaired')
  assert.equal(kioskState({ is_active: true, paired: true, online: false }), 'offline')
})
