// Cash-on-delivery confirmations: what ends the question to the customer, and
// what the scheduled job may do. lib/crm-qw/cod.ts against an in-memory PostgREST.
import test, { after, before, beforeEach, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '11111111-1111-4111-8111-111111111111'
const PHONE = '201000000001'
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000).toISOString()

let db: FakeDb
let cod: typeof import('../../lib/crm-qw/cod')
let server: typeof import('../../lib/crm-qw/server')
let lib: typeof import('../../lib/supabase'), realClient: typeof lib.supabaseAdmin, client: ReturnType<typeof realClient>
let due: () => { todo: string; late: boolean; order_row: Row }[] = () => []
const tables: Record<string, Row[]> = {}

describe('cash-on-delivery confirmations', () => {
  before(async () => {
    db = await startFakeDb(tables, { rpc: { crm_cod_due: () => due() } })
    process.env.JWT_SECRET ||= 'delivery-test-secret-0123456789abcdef'
    lib = await import('../../lib/supabase')
    realClient = lib.supabaseAdmin
    client = createClient(db.url, 'service-role-test')
    Object.defineProperty(lib, 'supabaseAdmin', { value: () => client })
    cod = await import('../../lib/crm-qw/cod')
    server = await import('../../lib/crm-qw/server')
  })
  after(async () => { Object.defineProperty(lib, 'supabaseAdmin', { value: realClient }); await db.close() })
  beforeEach(() => {
    Object.assign(tables, {
      users: [{ id: OWNER, language: 'en' }], plans: [], system_settings: [], whatsapp_instances: [], team_members: [], notifications: [],
      crm_orders: [], crm_qw_audit: [], crm_phone_blocklist: [],
      crm_qw_settings: [{ user_id: OWNER, cod: { enabled: true, no_answer_action: 'cancel' } }],
    })
    due = () => []
  })

  function order(p: Row = {}): Row {
    const o = {
      id: crypto.randomUUID(), user_id: OWNER, source: 'shopify', external_id: String(tables.crm_orders.length + 1), order_number: '1001', phone: PHONE, customer_name: 'Customer',
      currency: 'EGP', total: 100, items: [], payment_method: 'cod', payment_status: 'unpaid', status: 'awaiting_reply', status_reason: null,
      sent_at: hoursAgo(2), replied_at: null, reply_text: null, reminder_sent_at: null, store_sync_status: 'none', store_sync_attempts: 0, created_at: hoursAgo(2), updated_at: hoursAgo(2), ...p,
    }
    tables.crm_orders.push(o)
    return o
  }
  const now = (o: Row) => tables.crm_orders.find(x => x.id === o.id)!
  const events = (o: Row) => tables.crm_qw_audit.filter(e => e.entity_id === o.id).map(e => e.action)
  const settings = async () => (await server.loadSettings(client, OWNER)).cod

  test('a payment answers the question and never sends a new status to the store', async () => {
    for (const status of ['pending', 'awaiting_reply', 'failed']) {
      const o = order({ status })
      await cod.applyStoreNews(client, { ...o }, { paid: true })
      assert.deepEqual([now(o).status, now(o).status_reason, now(o).payment_status, now(o).store_sync_status], ['confirmed', 'paid', 'paid', 'none'], status)
    }
    // held for a risk or an unclear reply: the money settles that; a date still has to be agreed on
    const risky = order({ status: 'flagged', status_reason: 'high_risk' })
    await cod.applyStoreNews(client, { ...risky }, { paid: true })
    assert.equal(now(risky).status, 'confirmed')
    for (const p of [{ status: 'reschedule_requested' }, { status: 'flagged', status_reason: 'no_date' }, { status: 'no_answer', status_reason: 'no_answer_flagged' }]) {
      const o = order(p)
      await cod.applyStoreNews(client, { ...o }, { paid: true })
      assert.deepEqual([now(o).status, now(o).payment_status], [p.status, 'paid'])
    }
  })

  test('"mark as unpaid" opens the question again, without a surprise time-out', async () => {
    const s = await settings()
    const fresh = order(), old = order({ sent_at: hoursAgo(30) })
    for (const o of [fresh, old]) {
      await cod.applyOrderAction(client, { ...o }, 'mark_paid', { settings: { ...s, push_to_store: false }, actorType: 'user' })
      await cod.applyOrderAction(client, { ...now(o) }, 'mark_unpaid', { settings: s, actorType: 'user' })
    }
    assert.deepEqual([now(fresh).status, now(fresh).payment_status], ['awaiting_reply', 'unpaid'])
    assert.equal(now(old).status, 'flagged')
  })

  test('cancelled, refunded or shipped in the store', async () => {
    const waiting = order()
    await cod.applyStoreNews(client, { ...waiting }, { cancelled: true })
    assert.deepEqual([now(waiting).status, now(waiting).status_reason, now(waiting).store_sync_status], ['cancelled', 'store_cancelled', 'none'])
    await cod.applyStoreNews(client, { ...now(waiting) }, { cancelled: true })
    assert.deepEqual(events(waiting), ['cancel'])

    // our own cancellation comes back from the store
    const ours = order({ status: 'no_answer', status_reason: 'no_answer_cancelled', store_sync_status: 'synced' })
    await cod.applyStoreNews(client, { ...ours }, { cancelled: true })
    assert.equal(now(ours).status, 'no_answer')

    const returned = order({ status: 'confirmed' }), open = order()
    await cod.applyStoreNews(client, { ...returned }, { refunded: true })
    await cod.applyStoreNews(client, { ...open }, { refunded: true })
    assert.deepEqual([now(returned).status, now(open).status], ['confirmed', 'cancelled'])

    const sent = order(), confirmed = order({ status: 'confirmed' })
    await cod.applyStoreNews(client, { ...sent }, { shipped: true })
    await cod.applyStoreNews(client, { ...confirmed }, { shipped: true, paid: true })
    assert.deepEqual([now(sent).status, now(sent).status_reason], ['not_required', 'store_shipped'])
    assert.deepEqual([now(confirmed).status, now(confirmed).payment_status], ['confirmed', 'paid'])
    // delivered and paid: there is no date left to agree on
    for (const p of [{ status: 'reschedule_requested' }, { status: 'flagged', status_reason: 'no_date' }]) {
      const o = order(p)
      await cod.applyStoreNews(client, { ...o }, { paid: true, shipped: true })
      assert.deepEqual([now(o).status, now(o).payment_status], ['not_required', 'paid'])
    }
  })

  test('customer answers: another date, unclear words, a voice note, a late button', async () => {
    const say = (text: string | null, buttonPayload?: string) => cod.handleCodInbound({ userId: OWNER, from: PHONE, text, buttonPayload })
    const o = order()
    assert.equal(await say('Another date'), true)
    assert.equal(now(o).status, 'reschedule_requested')
    assert.equal(await say('No problem, thank you'), false) // not a cancellation, not a date
    assert.equal(now(o).status, 'reschedule_requested')
    assert.equal(await say('Friday after 5'), true)
    assert.deepEqual([now(o).status, now(o).rescheduled_to], ['rescheduled', 'Friday after 5'])

    const unclear = order({ order_number: '1002' })
    assert.equal(await say('How much is the delivery?'), false)
    assert.deepEqual([now(unclear).status, now(unclear).reply_text], ['awaiting_reply', 'How much is the delivery?'])
    assert.equal(await say(null), false)
    assert.equal(now(unclear).reply_text, 'How much is the delivery?')
    assert.ok(now(unclear).replied_at)
    await say('yes')
    assert.equal(now(unclear).status, 'confirmed')

    const held = order({ status: 'no_answer', status_reason: 'no_answer_flagged' }), cancelled = order({ status: 'no_answer', status_reason: 'no_answer_cancelled' })
    await say('Confirm', `cod:${held.id}:confirm`)
    await say('Confirm', `cod:${cancelled.id}:confirm`)
    assert.deepEqual([now(held).status, now(cancelled).status], ['confirmed', 'no_answer'])
  })

  test('the job never overrides an answer or a payment that came first', async () => {
    const answered = order(), paid = order(), silent = order(), undated = order({ status: 'reschedule_requested' }), late = order()
    const rows = [answered, paid, silent, late].map(o => ({ todo: 'no_answer', late: o === late, order_row: { ...o } }))
    Object.assign(now(answered), { status: 'confirmed' })
    Object.assign(now(paid), { payment_status: 'paid' })
    due = () => [...rows, { todo: 'no_date', late: false, order_row: { ...undated } }]
    const r = await cod.runCodJobs(5000)
    assert.deepEqual([now(answered).status, now(paid).status], ['confirmed', 'awaiting_reply'])
    assert.deepEqual([now(silent).status, now(silent).status_reason], ['no_answer', 'no_answer_cancelled'])
    assert.notEqual(now(silent).store_sync_status, 'none')
    // days late: closed here only
    assert.deepEqual([now(late).status_reason, now(late).store_sync_status], ['no_answer_flagged', 'none'])
    assert.deepEqual([now(undated).status, now(undated).status_reason, now(undated).store_sync_status], ['flagged', 'no_date', 'none'])
    assert.deepEqual(tables.notifications.map(n => [n.user_id, n.code]), [[OWNER, 'cod_order_decide']])
    assert.deepEqual(r, { reminders: 0, timeouts: 2, review: 1, synced: 0 })
  })

  test('one reminder per order, also when two runs overlap', async () => {
    const o = order(), decided = order({ status: 'confirmed' })
    due = () => [o, decided].map(x => ({ todo: 'reminder', late: false, order_row: { ...x, status: 'awaiting_reply', reminder_sent_at: null } }))
    const runs = await Promise.all([cod.runCodJobs(5000), cod.runCodJobs(5000)])
    assert.equal(runs[0].reminders + runs[1].reminders, 1)
    assert.equal(now(o).status, 'awaiting_reply') // no number connected: the question stays open
  })
})
