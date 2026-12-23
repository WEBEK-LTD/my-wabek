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
  let processEvents: typeof import('../../lib/crm-automation/engine').processEvents
  let scanTimeTriggers: typeof import('../../lib/crm-automation/engine').scanTimeTriggers
  let runDueSteps: typeof import('../../lib/crm-automation/sequences').runDueSteps
  let sendToContact: typeof import('../../lib/crm-automation/send').sendToContact
  const empty = (): Record<string, Row[]> => ({
    users: [], team_members: [], contacts: [], messages: [], whatsapp_instances: [],
    crm_sequences: [], crm_sequence_steps: [], crm_sequence_enrollments: [], crm_sequence_deliveries: [],
    crm_noreply_watch: [], commerce_orders: [], appointments: [], crm_deals: [],
    crm_automation_events: [], crm_automation_rules: [], crm_automation_runs: [], crm_automation_settings: [], crm_assignment_log: [], crm_member_presence: [], crm_member_shifts: [],
  })
  const tables = empty()
  const down = new Set<string>()
  const sent: { userId: string; instanceId: string; to: string }[] = []
  let fake: FakeDb
  let db: DB

  before(async () => {
    fake = await startFakeDb(tables, {
      unique: { crm_automation_runs: ['rule_id', 'dedupe_key'] }, down,
      rpc: {
        // Stand-ins for migration 555 (the real ones choose and give the accounts turns).
        crm_sequence_due: () => tables.crm_sequence_enrollments.filter(e => e.status === 'active' && String(e.next_run_at) <= new Date().toISOString()),
        crm_automation_claim_events: a => {
          const rows = tables.crm_automation_events.filter(e => !e.processed_at && !e.claimed_at).slice(0, Number(a.p_limit))
          for (const e of rows) Object.assign(e, { claimed_at: new Date().toISOString(), attempts: Number(e.attempts) + 1 })
          return rows
        },
        crm_rule_due: a => tables.contacts.map((c, i) => ({ deal_id: null, contact_id: c.id, task_id: null, dedupe_key: `k${i}` }))
          .map(d => ({ ...d, run: tables.crm_automation_runs.find(r => r.rule_id === a.p_rule && r.dedupe_key === d.dedupe_key) }))
          .filter(d => !d.run || d.run.error === 'interrupted').slice(0, Number(a.p_limit)).map(({ run, ...d }) => ({ ...d, resume: !!run })),
      },
    })
    process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
    // Loaded only now: lib/supabase reads the address when it is loaded.
    ;({ executeRule, processEvents, scanTimeTriggers } = await import('../../lib/crm-automation/engine'))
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

  test('time triggers: everything the database reports is handled, in batches, and a cut-off run goes on where it stopped', async () => {
    const owner = id(1)
    tables.whatsapp_instances = [number(11, owner)]
    tables.contacts = Array.from({ length: 45 }, (_, i) => contact(100 + i, owner))
    tables.crm_automation_rules = [{
      id: id(61), user_id: owner, name: 'Chase', is_active: true, trigger: 'customer_no_reply', trigger_config: { days: 3, scope: 'message' }, conditions: [],
      actions: [{ type: 'send_whatsapp', text: 'Still interested?' }, { type: 'add_tag', tag: 'chased' }], run_count: 0,
    }]
    // One was cut off after its message: only the tag is missing.
    tables.crm_automation_runs = [{ id: id(900), rule_id: id(61), user_id: owner, contact_id: id(100), dedupe_key: 'k0', status: 'failed', error: 'interrupted', detail: [{ type: 'send_whatsapp', ok: true }], created_at: ago(0.1) }]
    assert.equal((await scanTimeTriggers(db, planOf, soon())).runs, 45)
    assert.equal(sent.length, 44)
    assert.ok(!sent.some(s => s.to === '20100000000100'))
    assert.ok(tables.contacts.every(c => (c.tags as string[]).includes('chased')))
    assert.ok(tables.crm_automation_runs.every(r => r.status === 'success' && !r.error))
  })

  const tagRule = (n: number, owner: string, tag: string) => ({ id: id(n), user_id: owner, name: tag, is_active: true, trigger: 'tag_added', trigger_config: { tag: 'new' }, conditions: [], actions: [{ type: 'add_tag', tag }], run_count: 0, created_at: ago(1) })
  const tagEvent = (n: number, owner: string, contactId: string) => ({ id: n, user_id: owner, kind: 'tag_added', deal_id: null, contact_id: contactId, data: { tags: ['new'] }, attempts: 0, processed_at: null, claimed_at: null })

  test('events: all are done until the time is used, a failure stays in the queue, the others go on', async () => {
    const [a, b] = [id(1), id(2)]
    tables.contacts = [contact(21, a), contact(22, b)]
    tables.crm_automation_rules = [tagRule(61, a, 'x'), tagRule(62, b, 'y')]
    tables.crm_automation_events = [...Array.from({ length: 50 }, (_, i) => tagEvent(i + 1, a, id(21))), tagEvent(51, b, id(22))]
    const failing = async (owner: string) => { if (owner === b) throw new Error('database away'); return plan }
    const r = await processEvents(db, failing, soon())
    assert.equal(r.events, 50)
    const last = tables.crm_automation_events[50]
    assert.deepEqual([last.processed_at, last.attempts, !!last.claimed_at], [null, 1, true]) // tried again when the claim ends
    last.claimed_at = null
    assert.equal((await processEvents(db, planOf, soon())).runs, 1)
    assert.deepEqual(tables.contacts[1].tags, ['y'])
  })

  test('events: out of time, they are free for the next run', async () => {
    const a = id(1)
    tables.contacts = [contact(21, a)]
    tables.crm_automation_rules = [tagRule(61, a, 'x'), tagRule(62, a, 'y')]
    tables.crm_automation_events = [tagEvent(1, a, id(21)), tagEvent(2, a, id(21))]
    let over = false
    const until = { valueOf: () => (over ? 0 : Date.now() + 5000) } as unknown as number // "time is up" once the first rule ran
    const r = await processEvents(db, async () => { over = tables.crm_automation_runs.length > 0; return plan }, until)
    assert.equal(r.events, 1)
    assert.deepEqual(tables.crm_automation_events.map(e => [!!e.processed_at, e.claimed_at]).slice(1), [[false, null]])
    assert.equal((await processEvents(db, planOf, soon())).events, 1)
    assert.equal(tables.crm_automation_runs.length, 4) // each rule once per event
  })

  const enrolled = (over: Row = {}, seq: Row = {}) => {
    const a = id(1)
    tables.whatsapp_instances = [number(11, a)]
    tables.contacts = [contact(21, a)]
    tables.crm_sequences = [{ id: id(31), user_id: a, name: 'S', is_active: true, instance_id: null, send_window: null, stop_on_payment: true, ...seq }]
    tables.crm_sequence_steps = [{ id: id(41), user_id: a, sequence_id: id(31), position: 0, delay_minutes: 0, kind: 'text', config: { text: 'Hello' } }]
    tables.crm_sequence_enrollments = [{ id: id(51), user_id: a, sequence_id: id(31), contact_id: id(21), deal_id: null, status: 'active', next_step: 0, next_run_at: ago(0.001), enrolled_at: ago(2), ...over }]
    return a
  }
  test('a sequence stops for a payment since the start, not for an old order that was touched', async () => {
    const a = enrolled()
    const order = { id: id(81), user_id: a, contact_id: id(21), payment_status: 'paid', paid_at: ago(30), updated_at: ago(1) }
    tables.commerce_orders = [order]
    assert.equal((await runDueSteps(db, planOf, soon())).sent, 1)
    enrolled()
    tables.commerce_orders = [{ ...order, paid_at: ago(1) }]
    assert.equal((await runDueSteps(db, planOf, soon())).sent, 0)
    assert.equal(tables.crm_sequence_enrollments[0].stop_reason, 'payment')
  })
  test('hours without an open day hold the message; a check that failed is not "no"', async () => {
    const closed = { timezone: 'UTC', days: Array.from({ length: 7 }, () => ({ open: false, start: '09:00', end: '17:00' })) }
    enrolled({}, { send_window: closed })
    assert.equal((await runDueSteps(db, planOf, soon())).sent, 0)
    assert.equal(tables.crm_sequence_enrollments[0].status, 'active')
    assert.ok(Date.parse(String(tables.crm_sequence_enrollments[0].next_run_at)) > Date.now() + 50 * 60_000)
    enrolled()
    down.add('commerce_orders')
    assert.equal((await runDueSteps(db, planOf, soon())).sent, 0)
    down.clear()
    assert.equal(tables.crm_sequence_enrollments[0].status, 'active')
  })

  test('an alert is ended by the automatic step that answered the message, and only by that message', async () => {
    const { watchInbound, endWatchOf } = await import('../../lib/crm-automation/noreply')
    const a = id(1)
    const settings = { noreply_enabled: true, noreply_minutes: 15, escalate_enabled: false, noreply_business_hours: false } as never
    const hello = (messageId: string) => watchInbound({ db, ownerId: a, plan, settings, conversationId: id(91), contactId: id(21), instanceId: id(11), messageId })
    await hello(id(101)) // STOP, answered by the confirmation
    assert.equal(tables.crm_noreply_watch.length, 1)
    await endWatchOf(id(101))
    assert.equal(tables.crm_noreply_watch.length, 0)
    await hello(id(102)) // a question, then the answer to a survey: the question still waits
    await hello(id(103))
    await endWatchOf(id(103))
    assert.deepEqual(tables.crm_noreply_watch.map(w => w.message_id), [id(102)])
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
