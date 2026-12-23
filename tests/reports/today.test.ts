// The day figures against a stand-in database: npm run test:reports
import '../governance/next-stub.mjs'
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import type { DB, ReportSettings } from '../../lib/reports/server'

const [OWNER, MEMBER, SUSPENDED, REMOVED, OTHER] = [1, 2, 3, 4, 5].map(n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
const NOW = new Date('2026-12-23T09:00:00Z')
const MONEY = { currency: 'USD', conv: () => 0, to: () => () => 0 }
const settings = { hot_lead_score: 70, unanswered_after_min: 30 } as ReportSettings

describe('my day: appointments', () => {
  const appt = (id: string, staff_id: string | null, more: Row = {}): Row => ({ id, user_id: OWNER, staff_id, status: 'confirmed', starts_at: '2026-12-23T12:00:00Z', ...more })
  const tables: Record<string, Row[]> = {
    users: [{ id: OWNER, name: 'Owner', email: null }],
    team_members: [
      { user_id: MEMBER, owner_id: OWNER, name: 'Member', role: 'agent', status: 'active' },
      { user_id: SUSPENDED, owner_id: OWNER, name: 'Suspended', role: 'agent', status: 'suspended' },
    ],
    appointment_staff: [
      { id: 's-linked', user_id: OWNER, member_user_id: MEMBER }, { id: 's-plain', user_id: OWNER, member_user_id: null },
      { id: 's-suspended', user_id: OWNER, member_user_id: SUSPENDED }, { id: 's-removed', user_id: OWNER, member_user_id: REMOVED },
    ],
    appointments: [
      appt('1', 's-linked'), appt('2', 's-linked', { status: 'pending' }),
      appt('3', 's-plain'), appt('4', null), appt('5', 's-suspended'), appt('6', 's-removed'),
      appt('7', 's-linked', { status: 'cancelled' }), appt('8', 's-plain', { starts_at: '2026-12-24T12:00:00Z' }), appt('9', 's-plain', { user_id: OTHER }),
    ],
    crm_tasks: [], contacts: [], crm_deals: [], conversation_assignments: [], messages: [], crm_goals: [],
  }
  let fake: FakeDb, asked: Row, waiting: Row[] = []
  let db: DB
  let teamDay: typeof import('../../lib/reports/today').teamDay
  before(async () => {
    teamDay = (await import('../../lib/reports/today')).teamDay
    fake = await startFakeDb(tables, { rpc: { conversations_waiting: a => { asked = a; return waiting } } })
    db = createClient(fake.url, 'service-role-test', { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as DB
  })
  after(() => fake.close())
  const counts = async (only?: string) =>
    Object.fromEntries((await teamDay(db, OWNER, settings, 'UTC', MONEY, NOW, only)).people.map(p => [p.name, p.appointments_today]))

  test('a linked member sees their own, the owner everything without an active member', async () => {
    assert.deepEqual(await counts(), { Owner: 4, Member: 2 })
    assert.deepEqual(await counts(MEMBER), { Member: 2 })
    assert.deepEqual(await counts(OWNER), { Owner: 4 })
  })

  test('customers who wait: per person, and without a name when nobody active has the conversation', async () => {
    waiting = [{ assigned_to: MEMBER, waiting: 3 }, { assigned_to: SUSPENDED, waiting: 2 }, { assigned_to: null, waiting: 5 }]
    const day = await teamDay(db, OWNER, settings, 'UTC', MONEY, NOW)
    assert.deepEqual([day.people.find(p => p.member_id === MEMBER)!.unanswered, day.unassigned_waiting], [3, 7])
    assert.deepEqual([asked.p_owner, asked.p_since, asked.p_before], [OWNER, '2026-12-16T09:00:00.000Z', '2026-12-23T08:30:00.000Z'])
    assert.equal((await teamDay(db, OWNER, settings, 'UTC', MONEY, NOW, MEMBER)).unassigned_waiting, 0)
  })
})
