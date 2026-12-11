// Strict data isolation of the customer portal: a portal session only ever
// sees rows of ITS contact in ITS account. Runs every loader of
// lib/portal/data.ts against an in-memory database holding two accounts,
// two customers in account A, and a customer in account B who has the SAME
// phone number as A's customer.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fileForDownload, loadPortalData, loadTicketThread, type Db, type PortalScope,
} from '@/lib/portal/data'
import { parseSections } from '@/lib/portal/core'

type Row = Record<string, any>

/** Minimal supabase-js style query builder over arrays; records every query's filters. */
function fakeDb(tables: Record<string, Row[]>) {
  const log: { table: string; filters: string[] }[] = []
  const db: Db = {
    from(table: string) {
      const filters: [string, (r: Row) => boolean][] = []
      let order: { col: string; asc: boolean } | null = null
      let limit = Infinity
      const entry = { table, filters: [] as string[] }
      log.push(entry)
      const q: any = {
        select() { return q },
        eq(c: string, v: unknown) { entry.filters.push(`${c}=`); filters.push([c, r => r[c] === v]); return q },
        neq(c: string, v: unknown) { filters.push([c, r => r[c] !== v]); return q },
        in(c: string, vs: unknown[]) { entry.filters.push(`${c} in`); filters.push([c, r => vs.includes(r[c])]); return q },
        is(c: string, v: unknown) { filters.push([c, r => (r[c] ?? null) === v]); return q },
        gte(c: string, v: string) { filters.push([c, r => String(r[c]) >= v]); return q },
        gt(c: string, v: string) { filters.push([c, r => String(r[c]) > v]); return q },
        order(c: string, o?: { ascending?: boolean }) { order = { col: c, asc: o?.ascending !== false }; return q },
        limit(n: number) { limit = n; return q },
        then(resolve: (v: { data: Row[]; error: null }) => void) {
          let out = (tables[table] || []).filter(r => filters.every(([, f]) => f(r)))
          if (order) { const { col, asc } = order; out = out.slice().sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1)) }
          resolve({ data: out.slice(0, limit), error: null })
        },
      }
      return q
    },
  }
  return { db, log }
}

const A = 'acct-a', B = 'acct-b'
const A1 = 'contact-a1', A2 = 'contact-a2', B1 = 'contact-b1'
const P1 = '966500000001', P2 = '966500000002'
const at = (d: number) => new Date(Date.UTC(2026, 11, d)).toISOString()

/** One row per (account, contact) plus a phone-only row per account, tagged with its owner. */
function seed(): Record<string, Row[]> {
  const who = [
    { user_id: A, contact_id: A1, phone: P1, tag: 'A1' },
    { user_id: A, contact_id: A2, phone: P2, tag: 'A2' },
    { user_id: B, contact_id: B1, phone: P1, tag: 'B1' }, // same number as A1, other account
  ]
  const orphan = [
    { user_id: A, contact_id: null, phone: `+${P1}`, tag: 'A1' }, // phone-only row of A1
    { user_id: A, contact_id: null, phone: P2, tag: 'A2' },
    { user_id: B, contact_id: null, phone: P1, tag: 'B1' },
  ]
  const all = [...who, ...orphan]
  const t: Record<string, Row[]> = {}
  t.contacts = who.map(w => ({ id: w.contact_id, user_id: w.user_id, phone: w.phone, name: w.tag, email: null, opted_out: false }))
  t.commerce_orders = all.map((w, i) => ({ id: `ord-${w.tag}-${i}`, tag: w.tag, user_id: w.user_id, contact_id: w.contact_id, customer_phone: w.phone, number: i, status: 'new', payment_status: 'unpaid', currency: 'SAR', total: 10, amount_paid: 0, created_at: at(i + 1) }))
  t.commerce_order_items = t.commerce_orders.map(o => ({ order_id: o.id, user_id: o.user_id, name: `item-${o.tag}`, quantity: 1, line_total: 10 }))
  t.commerce_payments = t.commerce_orders.flatMap(o => [
    { id: `pay-${o.id}`, tag: o.tag, order_id: o.id, user_id: o.user_id, url: `https://pay.test/${o.id}`, status: 'pending', expires_at: null, created_at: o.created_at },
    { id: `paid-${o.id}`, tag: o.tag, order_id: o.id, user_id: o.user_id, amount: 5, currency: 'SAR', status: 'paid', reference_code: null, paid_at: o.created_at, created_at: o.created_at },
  ])
  t.integration_records = all.map((w, i) => ({ id: `inv-${w.tag}-${i}`, tag: w.tag, user_id: w.user_id, contact_id: w.contact_id, phone: w.phone, kind: 'invoice', stage: 'unpaid', data: { number: `INV-${w.tag}` }, synced_at: at(i + 1) }))
  t.quotes = all.map((w, i) => ({ id: `q-${w.tag}-${i}`, tag: w.tag, user_id: w.user_id, contact_id: w.contact_id, customer_phone: w.phone, status: 'sent', public_token: `tok-${w.tag}-${i}`, number: `Q-${i}`, total: 1, currency: 'SAR', created_at: at(i + 1) }))
  t.helpdesk_tickets = who.map((w, i) => ({ id: `t-${w.tag}`, tag: w.tag, user_id: w.user_id, contact_id: w.contact_id, number: i, subject: `s-${w.tag}`, status: 'open', created_at: at(i + 1) }))
  t.helpdesk_ticket_events = t.helpdesk_tickets.flatMap(tk => [
    { id: `ev-c-${tk.tag}`, ticket_id: tk.id, user_id: tk.user_id, type: 'comment', body: `public ${tk.tag}`, data: null, created_at: at(2) },
    { id: `ev-n-${tk.tag}`, ticket_id: tk.id, user_id: tk.user_id, type: 'note', body: `INTERNAL ${tk.tag}`, data: null, created_at: at(3) },
  ])
  t.appointments = all.map((w, i) => ({ id: `ap-${w.tag}-${i}`, tag: w.tag, user_id: w.user_id, contact_id: w.contact_id, customer_phone: w.phone, status: 'confirmed', starts_at: at(20 + i), ends_at: at(20 + i), manage_token: `m-${w.tag}-${i}`, service_id: null, staff_id: null, price: 0, currency: 'SAR' }))
  t.warranties = who.map(w => ({ id: `w-${w.tag}`, tag: w.tag, user_id: w.user_id, contact_id: w.contact_id, product_name: `p-${w.tag}`, status: 'active', expires_on: '2027-12-01' }))
  t.contact_files = who.flatMap(w => [
    { id: `f-${w.tag}`, tag: w.tag, user_id: w.user_id, contact_id: w.contact_id, name: `f-${w.tag}.pdf`, shared_with_customer: true, storage_path: `p/${w.tag}`, created_at: at(1) },
    { id: `f-private-${w.tag}`, tag: w.tag, user_id: w.user_id, contact_id: w.contact_id, name: 'private.pdf', shared_with_customer: false, storage_path: 'x', created_at: at(2) },
  ])
  t.loyalty_accounts = who.map(w => ({ id: `la-${w.tag}`, tag: w.tag, user_id: w.user_id, phone: w.phone, contact_id: w.contact_id, points_balance: w.tag === 'A1' ? 120 : 999, lifetime_points: 1 }))
  t.loyalty_transactions = t.loyalty_accounts.map(l => ({ account_id: l.id, user_id: l.user_id, points: 5, kind: 'earn', note: l.tag, created_at: at(1) }))
  return t
}

const scopeA1: PortalScope = { userId: A, contactId: A1, phone: P1 }

test('every section returns only the signed-in customer’s rows', async () => {
  const tables = seed()
  const { db } = fakeDb(tables)
  const d = await loadPortalData(db, scopeA1, parseSections(null))
  const tagOf = (table: string, id: string) => tables[table].find(r => r.id === id)?.tag
  assert.equal(d.profile?.name, 'A1')
  assert.ok(d.orders!.length === 2, 'own linked + own phone-only order')
  for (const o of d.orders!) {
    assert.equal(tagOf('commerce_orders', o.id), 'A1')
    assert.ok(o.items.every(i => i.name === 'item-A1'))
    assert.match(o.pay_url || '', /A1/)
  }
  assert.ok(d.invoices!.length > 0)
  for (const i of d.invoices!) assert.ok(tagOf('integration_records', i.id) === 'A1' || tables.commerce_payments.find(p => p.id === i.id)?.tag === 'A1', i.id)
  assert.ok(d.quotes!.length === 2 && d.quotes!.every(q => tagOf('quotes', q.id) === 'A1'))
  assert.deepEqual(d.tickets!.map(t => t.id), ['t-A1'])
  assert.ok(d.appointments!.length === 2 && d.appointments!.every(a => tagOf('appointments', a.id) === 'A1'))
  assert.deepEqual(d.warranties!.map(w => w.id), ['w-A1'])
  assert.deepEqual(d.files!.map(f => f.id), ['f-A1'], 'private files are never listed')
  assert.equal(d.loyalty!.points_balance, 120)
  assert.ok(d.loyalty!.recent.every(r => r.note === 'A1'))
})

test('same phone number in another account never leaks', async () => {
  const tables = seed()
  const { db } = fakeDb(tables)
  const d = await loadPortalData(db, { userId: B, contactId: B1, phone: P1 }, parseSections(null))
  const json = JSON.stringify(d)
  assert.ok(!json.includes('A1'), 'no account A data for account B’s customer')
  assert.ok(json.includes('B1'))
})

test('another customer’s ticket, files and internal notes are unreachable', async () => {
  const { db } = fakeDb(seed())
  assert.equal(await loadTicketThread(db, scopeA1, 't-A2'), null)
  assert.equal(await loadTicketThread(db, scopeA1, 't-B1'), null)
  const own = await loadTicketThread(db, scopeA1, 't-A1')
  assert.ok(own)
  assert.deepEqual(own!.messages.map(m => m.body), ['public A1'])
  assert.equal(await fileForDownload(db, scopeA1, 'f-A2'), null)
  assert.equal(await fileForDownload(db, scopeA1, 'f-B1'), null)
  assert.equal(await fileForDownload(db, scopeA1, 'f-private-A1'), null)
  assert.equal((await fileForDownload(db, scopeA1, 'f-A1'))?.storage_path, 'p/A1')
})

test('every query is filtered by the account', async () => {
  const { db, log } = fakeDb(seed())
  await loadPortalData(db, scopeA1, parseSections(null))
  await loadTicketThread(db, scopeA1, 't-A1')
  assert.ok(log.length > 10)
  for (const q of log) assert.ok(q.filters.includes('user_id='), `${q.table} queried without user_id`)
})

test('switched-off sections are not loaded at all', async () => {
  const { db, log } = fakeDb(seed())
  const d = await loadPortalData(db, scopeA1, parseSections({ orders: false, tickets: false, files: false }))
  assert.equal(d.orders, undefined)
  assert.equal(d.tickets, undefined)
  assert.ok(!log.some(q => q.table === 'commerce_orders' && !d.invoices), 'orders only read for receipts')
  assert.ok(!log.some(q => q.table === 'contact_files'))
})
