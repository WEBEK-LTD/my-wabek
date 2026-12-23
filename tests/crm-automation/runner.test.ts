// The automation runner against a stand-in database: node scripts/run-ts-tests.mjs tests/crm-automation
import { after, before, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import * as wa from '../../lib/wa-smart-send'
import { runDueSteps } from '../../lib/crm-automation/sequences'
import { sendToContact } from '../../lib/crm-automation/send'
import type { AutomationPlan } from '../../lib/crm-automation/plan-fields'
import type { DB } from '../../lib/crm-automation/server'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const DAY = 86400_000
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()
const soon = () => Date.now() + 5000
const plan = {
  allow_deal_automation: true, allow_lead_assignment: true, allow_noreply_alerts: true, allow_sequences: true,
  allow_routing_rules: true, allow_shifts: true, allow_team_chat: true, max_automation_rules: -1, max_sequences: -1,
} as AutomationPlan
const planOf = async () => plan

const number = (n: number, owner: string) => ({ id: id(n), user_id: owner, status: 'connected', instance_type: 'wa_web', created_at: ago(30) })
const contact = (n: number, owner: string) => ({ id: id(n), user_id: owner, phone: `2010000000${n}`, name: `Contact ${n}`, tags: [], variables: {}, opted_out: false, is_blocked: false })

describe('automation runner', () => {
  const empty = (): Record<string, Row[]> => ({
    users: [], team_members: [], contacts: [], messages: [], whatsapp_instances: [],
    crm_sequences: [], crm_sequence_steps: [], crm_sequence_enrollments: [], crm_sequence_deliveries: [],
    crm_automation_rules: [], crm_automation_runs: [], crm_automation_settings: [], crm_assignment_log: [], crm_member_presence: [], crm_member_shifts: [],
  })
  const tables = empty()
  const sent: { userId: string; instanceId: string; to: string }[] = []
  let fake: FakeDb
  let db: DB

  before(async () => {
    fake = await startFakeDb(tables, { unique: { crm_automation_runs: ['rule_id', 'dedupe_key'] } })
    db = createClient(fake.url, 'service-role-test', { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as DB
    Object.defineProperty(wa, 'smartSendWAWeb', {
      value: async (p: { userId: string; instanceId: string; to: string; contactId: string; source: string }) => {
        sent.push({ userId: p.userId, instanceId: p.instanceId, to: p.to })
        tables.messages.push({ id: `sent-${sent.length}`, user_id: p.userId, contact_id: p.contactId, campaign_id: null, direction: 'outbound', created_at: new Date().toISOString(), meta: { source: p.source } })
        return { messageId: 'x' }
      },
    })
  })
  after(() => fake.close())
  beforeEach(() => { Object.assign(tables, empty()); sent.length = 0 })

  test('sequence steps of several accounts leave from the number of their own account', async () => {
    const [a, b, c] = [id(1), id(2), id(3)]
    tables.whatsapp_instances = [number(12, b), number(13, c)] // account a has no connected number
    tables.contacts = [contact(21, a), contact(22, b), contact(23, c)]
    ;[a, b, c].forEach((owner, i) => {
      tables.crm_sequences.push({ id: id(31 + i), user_id: owner, name: 'Follow-up', is_active: true, instance_id: null, send_window: null })
      tables.crm_sequence_steps.push({ id: id(41 + i), user_id: owner, sequence_id: id(31 + i), position: 0, delay_minutes: 0, kind: 'text', config: { text: 'Hello' } })
      tables.crm_sequence_enrollments.push({ id: id(51 + i), user_id: owner, sequence_id: id(31 + i), contact_id: id(21 + i), deal_id: null, status: 'active', next_step: 0, next_run_at: ago(0.003 - i * 0.001), enrolled_at: ago(1) })
    })
    const r = await runDueSteps(db, planOf, soon())
    assert.deepEqual(sent, [
      { userId: b, instanceId: id(12), to: '201000000022' },
      { userId: c, instanceId: id(13), to: '201000000023' },
    ])
    assert.deepEqual([r.sent, r.completed], [2, 2])
    assert.deepEqual(tables.crm_sequence_enrollments.map(e => e.status), ['active', 'completed', 'completed'])
  })

  test('a number of another account is refused', async () => {
    const r = await sendToContact({ db, ownerId: id(1), instance: number(12, id(2)), phone: '201000000021', contactId: id(21), msg: { kind: 'text', text: 'Hello' }, tag: {} })
    assert.deepEqual([r.ok, r.code, sent.length], [false, 'no_instance', 0])
  })
})
