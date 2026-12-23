// The automation runner against a stand-in database: node scripts/run-ts-tests.mjs tests/crm-automation
import { after, before, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import type { RuleRow } from '../../lib/crm-automation/engine'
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
  let executeRule: typeof import('../../lib/crm-automation/engine').executeRule
  let scanTimeTriggers: typeof import('../../lib/crm-automation/engine').scanTimeTriggers
  let runDueSteps: typeof import('../../lib/crm-automation/sequences').runDueSteps
  let sendToContact: typeof import('../../lib/crm-automation/send').sendToContact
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
    process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
    // Loaded only now: lib/supabase reads the address when it is loaded.
    ;({ executeRule, scanTimeTriggers } = await import('../../lib/crm-automation/engine'))
    ;({ runDueSteps } = await import('../../lib/crm-automation/sequences'))
    ;({ sendToContact } = await import('../../lib/crm-automation/send'))
    const wa = await import('../../lib/wa-smart-send')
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

  test('"no reply to our message" runs once until the customer writes again', async () => {
    const owner = id(1)
    tables.whatsapp_instances = [number(11, owner)]
    tables.contacts = [contact(21, owner), contact(22, owner)]
    tables.crm_automation_rules = [{
      id: id(61), user_id: owner, name: 'Chase', is_active: true, trigger: 'customer_no_reply', trigger_config: { days: 3, scope: 'message' }, conditions: [],
      actions: [{ type: 'send_whatsapp', text: 'Still interested?' }], run_count: 0,
    }]
    let n = 0
    const write = (contactId: string, meta: Row | null, days = 0) =>
      tables.messages.push({ id: `m-${++n}`, user_id: owner, contact_id: contactId, campaign_id: null, direction: meta ? 'outbound' : 'inbound', created_at: ago(days), meta })
    const agent = { source: 'live_chat', sent_by: owner }
    const passDays = (days: number) => {
      for (const r of [...tables.messages, ...tables.crm_automation_runs]) r.created_at = new Date(Date.parse(String(r.created_at)) - days * DAY).toISOString()
    }
    const scan = async () => (await scanTimeTriggers(db, planOf, soon())).runs

    write(id(21), null, 4)
    write(id(21), agent, 3.5)
    write(id(22), { source: 'chatbot' }, 3.5) // an automatic message is not waited on
    assert.equal(await scan(), 1)
    assert.deepEqual(sent.map(s => s.to), ['201000000021'])
    assert.equal(await scan(), 0)

    passDays(3.5) // the reminder is now the last message of the chat
    assert.equal(await scan(), 0)

    write(id(21), agent) // we write again, the customer stays silent
    passDays(3.5)
    assert.equal(await scan(), 0)

    write(id(21), null) // the customer answers, then stops answering again
    passDays(0.1)
    write(id(21), agent)
    passDays(2)
    assert.equal(await scan(), 0)
    passDays(1.5)
    assert.equal(await scan(), 1)
    assert.equal(sent.length, 2)
  })

  test('round robin of a rule moves on although the assignment settings were never saved', async () => {
    const [owner, m2, m3] = [id(1), id(2), id(3)]
    tables.users = [owner, m2, m3].map((u, i) => ({ id: u, name: `Person ${i}`, email: `p${i}@example.com`, is_active: true }))
    tables.team_members = [m2, m3].map((u, i) => ({ id: id(71 + i), owner_id: owner, user_id: u, status: 'active', role: 'agent', permissions: { areas: { crm: 'edit' } } }))
    tables.contacts = [contact(21, owner), contact(22, owner), contact(23, owner)]
    const rule = { id: id(61), user_id: owner, name: 'Share leads', is_active: true, trigger: 'tag_added', trigger_config: {}, conditions: [], actions: [{ type: 'change_owner', mode: 'round_robin' }], run_count: 0 } as RuleRow
    for (const c of tables.contacts) await executeRule(db, plan, rule, { deal: null, contact: { ...c } as never, task: null }, `ev:${c.id}`)
    assert.equal(new Set(tables.contacts.map(c => c.owner_id)).size, 3)
    assert.equal(tables.crm_automation_settings.length, 1)
  })
})
