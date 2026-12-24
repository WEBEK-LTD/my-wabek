// Consent recorded by hand or through the API unsubscribes and subscribes the
// contact, without undoing what the customer did themselves.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID(), C = randomUUID(), PHONE = '966501234567'
const tables: Record<string, Row[]> = {
  users: [{ id: OWNER, email: 'owner@example.test' }], contacts: [], consent_records: [], webhooks: [], webhook_endpoints: [], outgoing_webhooks: [], zapier_hooks: [], automation_flows: [], automations: [], plans: [], sub_accounts: [],
}
let db: FakeDb
let lib: typeof import('../../lib/governance/consent')
before(async () => {
  db = await startFakeDb(tables, {})
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'governance-test-secret-0123456789abcdef'
  lib = await import('../../lib/governance/consent')
})
after(async () => { await db.close() })
beforeEach(() => { tables.contacts = [{ id: C, user_id: OWNER, phone: PHONE, opted_out: false }]; tables.consent_records = [] })

const apply = (status: 'granted' | 'withdrawn', purpose = 'marketing', phone = PHONE) =>
  lib.applyMarketingConsent({ ownerId: OWNER, phone, status, purpose, via: 'api' })
const log = (recorded_by: string | null, created_at: string) =>
  tables.consent_records.push({ id: randomUUID(), user_id: OWNER, contact_id: C, status: 'withdrawn', purpose: 'marketing', recorded_by, created_at })

test('withdrawn for marketing or everything unsubscribes the contact', async () => {
  assert.deepEqual(await apply('withdrawn'), { contactId: C, optedOut: true })
  assert.equal(tables.contacts[0].opted_out, true)
  tables.contacts[0].opted_out = false
  assert.equal((await apply('withdrawn', 'all')).optedOut, true)
})

test('another purpose does not touch marketing', async () => {
  assert.deepEqual(await apply('withdrawn', 'profiling'), { contactId: C, optedOut: false })
  assert.equal(tables.contacts[0].opted_out, false)
})

test('a number without a contact is saved as an unsubscribed contact, a grant creates nothing', async () => {
  const r = await apply('withdrawn', 'marketing', '+966 55 000 1111')
  const made = tables.contacts.find(c => c.id === r.contactId)
  assert.deepEqual([made?.phone, made?.opted_out, r.optedOut], ['966550001111', true, true])
  assert.deepEqual(await apply('granted', 'marketing', '966550002222'), { contactId: null, optedOut: false })
  assert.equal(tables.contacts.length, 2)
})

test('granted undoes a recorded withdrawal, not a STOP that came later', async () => {
  tables.contacts[0].opted_out = true
  log(OWNER, '2026-12-01T00:00:00Z')
  assert.equal((await apply('granted')).optedOut, false)
  assert.equal(tables.contacts[0].opted_out, false)
  tables.contacts[0].opted_out = true
  log(null, '2026-12-02T00:00:00Z')
  assert.equal((await apply('granted')).optedOut, true)
  assert.equal(tables.contacts[0].opted_out, true)
})

test('an opt-out nobody logged stays', async () => {
  tables.contacts[0].opted_out = true
  assert.deepEqual(await apply('granted'), { contactId: C, optedOut: true })
})
