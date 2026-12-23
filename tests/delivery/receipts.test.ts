// Payment receipts: one payment never pays two orders, whoever decides and in
// whatever order. lib/crm-qw/receipts.ts against an in-memory PostgREST; the
// "picture" of a receipt is the answer the vision model gives for it.
import test, { after, before, beforeEach, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import axios from 'axios'
import { createClient } from '@supabase/supabase-js'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222'
const CUSTOMER = '33333333-3333-4333-8333-333333333333'
const PAID = { is_receipt: true, amount: 500, currency: 'EGP', paid_at: null, sender_name: null, reference: '430012345678', confidence: 0.98 }

let db: FakeDb
let receipts: typeof import('../../lib/crm-qw/receipts')
let lib: typeof import('../../lib/supabase'), realClient: typeof lib.supabaseAdmin, client: ReturnType<typeof realClient>
const rpc: Record<string, (args: Row) => unknown> = {}
/** Answer of crm_same_payment (migration 489). */
const same = (rows: (receiptId: unknown) => Row[]) => { rpc.crm_same_payment = a => rows(a.p_receipt) }
let whileReading: (() => Promise<unknown>) | null = null
const read: string[] = []
const tables: Record<string, Row[]> = {}
const realFetch = globalThis.fetch, realPost = axios.post

describe('payment receipts', () => {
  before(async () => {
    db = await startFakeDb(tables, { rpc })
    process.env.JWT_SECRET ||= 'delivery-test-secret-0123456789abcdef'
    Object.assign(process.env, { OPENAI_API_KEY: 'test', NEXT_PUBLIC_SUPABASE_URL: 'https://127.0.0.1' }) // where the pictures are
    lib = await import('../../lib/supabase')
    realClient = lib.supabaseAdmin
    client = createClient(db.url, 'service-role-test')
    Object.defineProperty(lib, 'supabaseAdmin', { value: () => client })
    globalThis.fetch = (async (url: string, init?: RequestInit) => String(url).startsWith('https://127.0.0.1/')
      ? new Response(decodeURIComponent(new URL(url).hash.slice(1)), { headers: { 'content-type': 'image/jpeg' } })
      : realFetch(url, init)) as typeof fetch
    axios.post = (async (_url: string, body: { messages: { content: { image_url?: { url: string } }[] }[] }) => {
      const content = Buffer.from(body.messages[1].content[1].image_url!.url.split(',')[1], 'base64').toString()
      read.push(JSON.parse(content).reference)
      await whileReading?.()
      return { data: { choices: [{ message: { content } }] } }
    }) as typeof axios.post
    Object.defineProperty(await import('../../lib/commerce/access'), 'getCommerceAccess', { value: async () => ({ commerce: true }) })
    receipts = await import('../../lib/crm-qw/receipts')
  })
  after(async () => {
    Object.defineProperty(lib, 'supabaseAdmin', { value: realClient })
    globalThis.fetch = realFetch
    axios.post = realPost
    for (const k of ['OPENAI_API_KEY', 'NEXT_PUBLIC_SUPABASE_URL']) delete process.env[k]
    await db.close()
  })
  beforeEach(() => {
    const settings = { enabled: true, auto_mark_paid: true, auto_threshold: 0.8, reply_on_match: false, reply_on_review: false }
    Object.assign(tables, {
      users: [OWNER, OTHER].map(id => ({ id, language: 'en' })), plans: [], system_settings: [], whatsapp_instances: [], sub_accounts: [], growth_settings: [], crm_qw_audit: [],
      crm_orders: [], crm_payment_receipts: [], commerce_orders: [], commerce_order_items: [], commerce_order_events: [], commerce_payments: [], commerce_installments: [], commerce_settings: [], crm_qw_settings: [OWNER, OTHER].map(user_id => ({ user_id, receipts: settings })),
    })
    same(() => [])
    whileReading = null
    read.length = 0
  })

  function order(p: Row = {}): Row {
    const o = { id: crypto.randomUUID(), user_id: OWNER, source: 'api', external_id: null, order_number: String(1001 + tables.crm_orders.length), phone: '201000000001', contact_id: CUSTOMER, customer_name: null, currency: 'EGP', total: 500, status: 'awaiting_reply', status_reason: null, payment_status: 'unpaid', store_sync_status: 'none', created_at: new Date().toISOString(), ...p }
    tables.crm_orders.push(o)
    return o
  }
  function receipt(p: Row = {}, answer: Row = {}): Row {
    const media_url = `https://127.0.0.1/storage/receipt.jpg#${encodeURIComponent(JSON.stringify({ ...PAID, ...answer }))}`
    const r = { id: crypto.randomUUID(), user_id: OWNER, contact_id: CUSTOMER, phone: '201000000001', instance_id: null, media_url, media_mime_type: 'image/jpeg', status: 'queued', attempts: 0, matched_order_id: null, error: null, auto_replied: false, candidates: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...p }
    tables.crm_payment_receipts.push(r)
    return r
  }
  const paid = (o: Row) => tables.crm_orders.find(x => x.id === o.id)!.payment_status === 'paid'
  const state = (r: Row) => { const x = tables.crm_payment_receipts.find(y => y.id === r.id)!; return [x.status, x.error] }

  function shopOrder(p: Row = {}): Row {
    const o = { id: crypto.randomUUID(), user_id: OWNER, number: 501 + tables.commerce_orders.length, status: 'confirmed', payment_status: 'unpaid', approval_status: 'not_required', total: 500, amount_paid: 0, currency: 'EGP',
      payment_reference: null, customer_phone: null, customer_name: null, contact_id: CUSTOMER, external_source: null, external_id: null, source: 'manual', language: 'en', created_at: new Date().toISOString(), ...p }
    tables.commerce_orders.push(o)
    return o
  }
  const shop = (o: Row) => { const x = tables.commerce_orders.find(y => y.id === o.id)!; return [x.payment_status, Number(x.amount_paid)] }

  test('a certain match pays the order; a payment another receipt shows never does', async () => {
    const a = order(), first = receipt()
    await receipts.processReceipt(client, { ...first })
    assert.deepEqual([state(first), paid(a)], [['auto_matched', null], true])
    const stored = tables.crm_payment_receipts[0]
    assert.equal(stored.image_hash, createHash('sha256').update(decodeURIComponent(new URL(String(first.media_url)).hash.slice(1))).digest('hex'))

    const b = order(), again = receipt()
    same(id => (id === again.id ? [{ id: first.id, status: 'auto_matched' }] : []))
    await receipts.processReceipt(client, { ...again })
    assert.deepEqual([state(again), paid(b)], [['needs_review', 'duplicate'], false])

    // without the function (migration not applied) nobody can say whether it was used before
    delete rpc.crm_same_payment
    const c = receipt()
    await receipts.processReceipt(client, { ...c })
    assert.deepEqual([state(c)[0], paid(b)], ['needs_review', false])
  })

  test('another currency is not the same amount', async () => {
    const usd = order({ currency: 'USD' }), r = receipt()
    await receipts.processReceipt(client, { ...r })
    assert.deepEqual([state(r), paid(usd)], [['needs_review', null], false])
  })

  test('read again after its order was paid by hand: the next order with this amount stays unpaid', async () => {
    const a = order({ payment_status: 'paid' }), b = order(), r = receipt({ matched_order_id: a.id })
    await receipts.processReceipt(client, { ...r })
    assert.deepEqual([state(r), paid(b)], [['needs_review', 'duplicate'], false])
  })

  test('a person decides while the picture is being read: only that order is paid', async () => {
    const a = order({ total: 900 }), b = order(), r = receipt()
    whileReading = () => receipts.reviewReceipt(client, { ...r }, { action: 'approve', orderId: String(a.id), actorId: OWNER, notify: false })
    assert.equal(await receipts.processReceipt(client, { ...r }), null)
    assert.deepEqual([state(r)[0], paid(a), paid(b)], ['approved', true, false])

    // and a second decision on an old screen changes nothing
    assert.deepEqual(await receipts.reviewReceipt(client, { ...r }, { action: 'approve', orderId: String(b.id), actorId: OWNER }), { error: 'already_decided' })
    assert.equal(paid(b), false)
  })

  test('an order of the shop is matched and paid like the others', async () => {
    const o = shopOrder(), r = receipt()
    await receipts.processReceipt(client, { ...r })
    assert.deepEqual([state(r), shop(o)], [['auto_matched', null], ['paid', 500]])
    const saved = tables.crm_payment_receipts[0]
    assert.deepEqual([saved.matched_order_id, saved.matched_commerce_order_id], [null, o.id])
    assert.deepEqual(tables.commerce_payments.map(p => [p.amount, p.status, p.provider_ref]), [[500, 'paid', `receipt:${r.id}`]])
  })

  test('the same store order in both lists is one order', async () => {
    const cod = order({ source: 'shopify', external_id: '77' }), copy = shopOrder({ external_source: 'shopify', external_id: '77' }), r = receipt()
    await receipts.processReceipt(client, { ...r })
    assert.deepEqual([state(r)[0], paid(cod), shop(copy)[0]], ['auto_matched', true, 'unpaid'])
  })

  test('a wrong automatic match is corrected: the first order is unpaid again, the right one paid', async () => {
    const wrong = order(), r = receipt()
    await receipts.processReceipt(client, { ...r })
    assert.equal(paid(wrong), true)
    const right = shopOrder({ total: 700 }), saved = () => ({ ...tables.crm_payment_receipts[0] })
    // an ordinary decision never touches an automatic match
    assert.deepEqual(await receipts.reviewReceipt(client, saved(), { action: 'reject', actorId: OWNER }), { error: 'already_decided' })
    await receipts.reviewReceipt(client, saved(), { action: 'approve', orderId: String(right.id), actorId: OWNER, correct: true })
    assert.deepEqual([state(r)[0], paid(wrong), shop(right)], ['approved', false, ['partially_paid', 500]])
    assert.ok(tables.crm_qw_audit.some(a => a.action === 'corrected') && tables.crm_qw_audit.some(a => a.action === 'mark_unpaid'))
  })

  test('rejecting an automatic match takes the shop payment back, once', async () => {
    const o = shopOrder(), r = receipt()
    await receipts.processReceipt(client, { ...r })
    const seen = { ...tables.crm_payment_receipts[0] }
    await receipts.reviewReceipt(client, { ...seen }, { action: 'reject', actorId: OWNER, correct: true })
    assert.deepEqual([state(r)[0], shop(o), tables.commerce_payments[0].status], ['rejected', ['unpaid', 0], 'cancelled'])
    assert.deepEqual(await receipts.reviewReceipt(client, { ...seen }, { action: 'reject', actorId: OWNER, correct: true }), { error: 'already_decided' })
  })

  test('an order paid another way stays paid when its receipt is corrected', async () => {
    const o = order(), r = receipt()
    await receipts.processReceipt(client, { ...r })
    tables.crm_qw_audit.push({ id: crypto.randomUUID(), user_id: OWNER, entity_id: o.id, action: 'mark_paid', detail: { reason: 'store' }, created_at: new Date(Date.now() + 5000).toISOString() })
    await receipts.reviewReceipt(client, { ...tables.crm_payment_receipts[0] }, { action: 'reject', actorId: OWNER, correct: true })
    assert.equal(paid(o), true)
  })

  test('without an AI key receipts wait and use nothing', async () => {
    delete process.env.OPENAI_API_KEY
    try {
      const r = receipt()
      assert.equal(await receipts.processReceipt(client, { ...r }), null)
      assert.deepEqual([await receipts.runReceiptJobs(), state(r)[0], tables.crm_payment_receipts[0].attempts], [{ processed: 0 }, 'queued', 0])
    } finally { process.env.OPENAI_API_KEY = 'test' }
  })

  test('a saved decision is not reported as an error', async () => {
    order()
    const r = receipt({ status: 'needs_review', error: 'quota' })
    const out = await receipts.reviewReceipt(client, { ...r }, { action: 'reject', actorId: OWNER })
    assert.equal('error' in out, false)
    assert.equal(state(r)[0], 'rejected')
  })

  test('the job takes the first receipt of every account before anybody\'s second, and gives up after three stuck runs', async () => {
    const old = (min: number) => new Date(Date.now() - min * 60000).toISOString()
    for (let i = 0; i < 12; i++) receipt({ created_at: old(60 - i) }, { reference: `big-${i}` })
    receipt({ user_id: OTHER, contact_id: null, created_at: old(5) }, { reference: 'small' })
    const stuck = receipt({ status: 'processing', attempts: 3, updated_at: old(20) }), once = receipt({ status: 'processing', attempts: 1, updated_at: old(20) }, { reference: 'once more' })
    const { processed } = await receipts.runReceiptJobs()
    assert.ok(read.slice(0, 4).includes('small'), read.join())
    assert.equal(processed, 14)
    assert.deepEqual(state(stuck), ['needs_review', 'ai_error'])
    assert.equal(state(once)[0], 'needs_review')
  })
})
