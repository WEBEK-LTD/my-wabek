// The shop cancels a cart: no more reminders, and nothing else changes.
// Run: node scripts/run-ts-tests.mjs tests/growth/carts.test.ts
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const cart = (id: string, more: Row = {}): Row => ({ id, user_id: 'u', source: 'woocommerce', external_id: id, status: 'open', reminders_sent: 1, next_reminder_at: '2026-12-24T10:00:00.000Z', ...more })
const tables: Record<string, Row[]> = { abandoned_carts: [cart('wc-1'), cart('wc-2'), cart('wc-3', { status: 'recovered' }), cart('x', { external_id: 'wc-1', user_id: 'other' }), cart('y', { external_id: 'wc-1', source: 'api' })] }
const down = new Set<string>()
let db: FakeDb
before(async () => { db = await startFakeDb(tables, { down }); process.env.NEXT_PUBLIC_SUPABASE_URL = db.url; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k' })
after(() => db.close())

test('only this open cart of this shop is closed; an unknown one is not an error', async () => {
  const { cancelCart } = await import('../../lib/growth/carts')
  assert.deepEqual(await cancelCart('u', 'woocommerce', 'wc-1'), { ok: true, id: 'wc-1' })
  assert.deepEqual(await cancelCart('u', 'woocommerce', 'wc-3'), { ok: true, id: null })
  assert.deepEqual(await cancelCart('u', 'woocommerce', 'nope'), { ok: true, id: null })
  assert.deepEqual(tables.abandoned_carts.map(c => [c.id, c.status, !!c.next_reminder_at]), [['wc-1', 'opted_out', false], ['wc-2', 'open', true], ['wc-3', 'recovered', true], ['x', 'open', true], ['y', 'open', true]])
  down.add('abandoned_carts')
  assert.equal((await cancelCart('u', 'woocommerce', 'wc-2')).ok, false)
})
