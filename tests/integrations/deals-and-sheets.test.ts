// Won deals with their customer, one customer per person in the accounting
// programs, "Turn on sync", and when a Google Sheets sync runs again.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { NextApiRequest, NextApiResponse } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const USER = '11111111-1111-4111-8111-111111111111'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tables: Record<string, Row[]> = {}
let db: FakeDb
let engine: typeof import('@/lib/integrations/engine')
let providers: typeof import('@/lib/integrations/providers')
let admin: ReturnType<typeof import('@/lib/supabase').supabaseAdmin>
type Ctx = import('@/lib/integrations/types').ConnectorContext
type Conn = import('@/lib/integrations/server').ConnectionRow
type Req = { method?: string; url: string; query?: Record<string, unknown>; json?: any } // eslint-disable-line @typescript-eslint/no-explicit-any

const connRow = (provider: string, category: string, more: Row = {}) => ({
  id: uuid(1), user_id: USER, provider, category, status: 'connected', display_name: 'X', external_account_id: 'a', credentials: {}, settings: {},
  webhook_token: 't', import_only: false, sync_cursor: {}, last_sync_at: null, last_webhook_at: null, last_error: null, last_error_at: null, ...more,
})
/** Answers from `reply`; keeps what was asked. */
function provider(reply: (r: Req) => { status?: number; data?: unknown; text?: string }, settings: Row = {}, credentials: Row = { access_token: 'T', api_key: 'K' }) {
  const sent: Req[] = []
  const ctx = { credentials, settings, http: (async (r: Req) => { sent.push(r); const a = reply(r); const status = a.status ?? 200; return { status, ok: status < 300, headers: {}, data: a.data, text: a.text || '' } }) as never } as Ctx
  return { ctx, sent }
}

before(async () => {
  db = await startFakeDb(tables, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret'
  engine = await import('@/lib/integrations/engine')
  providers = await import('@/lib/integrations/providers')
  admin = (await import('@/lib/supabase')).supabaseAdmin()
})
after(() => db.close())
beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  Object.assign(tables, {
    users: [{ id: USER, plan_id: 'p', language: 'en' }], plans: [{ id: 'p' }], integration_connections: [], integration_records: [], integration_events: [], notifications: [],
    contacts: [], google_sheets_connections: [], sheets_sync_jobs: [], system_settings: [],
  })
})

test('Zoho: all pages of the deals changed since the last time, with the number of their contact', async () => {
  const z = provider(r => {
    if (r.url.includes('/Contacts')) return { data: { data: [{ id: '5', Full_Name: 'Sara Ali', Last_Name: 'Ali', Mobile: '+966 50 123 4567' }] } }
    const page = Number(r.query?.page || 1)
    return { data: { data: [{ id: `d${page}`, Deal_Name: 'D', Amount: 10, Contact_Name: { id: page === 1 ? '5' : '6', name: 'From deal' } }], info: { more_records: page < 3 } } }
  })
  const deals = await providers.CRM_CONNECTORS.zoho_crm!.listWonDeals!(z.ctx, '2026-12-01T00:00:00.000Z')
  assert.deepEqual(deals.map(d => d.externalId), ['d1', 'd2', 'd3'])
  assert.deepEqual([deals[0].contact!.phone, deals[1].contact!.phone, deals[1].contact!.name], ['966501234567', '', 'From deal'])
  assert.match(String(z.sent[0].query!.criteria), /Modified_Time:greater_than:2026-12-01T00:00:00\+00:00/)
})

test('QuickBooks: another person with the same name becomes a customer of their own; the known id is used first', async () => {
  const there = { Id: '1', DisplayName: 'Ahmed Ali', Mobile: { FreeFormNumber: '+20 111 111 1111' } }
  const book = (rows: Row[]) => provider(r => {
    if (r.method === 'POST') return { data: { Customer: { Id: '9', ...r.json } } }
    const m = /where (\w+) = '([^']*)'/.exec(decodeURIComponent(String(r.query?.query || r.url)))!
    return { data: { QueryResponse: { Customer: rows.filter(x => String(x[m[1]]) === m[2]) } } }
  }, { realm_id: '1' })
  const qbo = providers.ACCOUNTING_CONNECTORS.quickbooks!
  const other = book([there])
  assert.equal((await qbo.upsertCustomer(other.ctx, { externalId: '', name: 'Ahmed Ali', phone: '201002222222' })).externalId, '9')
  assert.equal(other.sent.find(r => r.method === 'POST')!.json.DisplayName, 'Ahmed Ali (+201002222222)')
  assert.equal((await qbo.upsertCustomer(book([there]).ctx, { externalId: '', name: 'Ahmed Ali', phone: '201111111111' })).externalId, '1')
  const known = book([there])
  assert.equal((await qbo.upsertCustomer(known.ctx, { externalId: '', name: 'Renamed', phone: '201002222222' }, '1')).externalId, '1')
  assert.equal(known.sent.length, 1)
})

test('a won deal without a customer makes no invoice; the next invoice goes to the customer of the last one', async () => {
  const acct = connRow('daftra', 'accounting') as unknown as Conn
  tables.integration_connections = [acct as unknown as Row]
  const daftra = providers.ACCOUNTING_CONNECTORS.daftra!
  const real = daftra.createInvoice
  const asked: Array<string | undefined> = []
  daftra.createInvoice = async (_c, inv) => { asked.push(inv.customerId); return { externalId: `i${asked.length}`, status: 'unpaid', customerId: '77' } }
  try {
    const deal = { externalId: 'D1', title: 'Big deal', won: true, amount: { amount: 5, currency: 'SAR' }, closedAt: '2026-12-01T00:00:00.000Z' }
    await assert.rejects(engine.createInvoiceForDeal(admin, acct, deal as never, { eInvoice: false }), /deal_no_contact/)
    assert.equal(asked.length, 0)
    const contact = { externalId: '', name: 'Sara', phone: '966501234567' }
    await engine.createInvoiceForDeal(admin, acct, { ...deal, contact } as never, { eInvoice: false })
    await engine.createInvoiceForDeal(admin, acct, { ...deal, externalId: 'D2', contact } as never, { eInvoice: false })
    assert.deepEqual(asked, [undefined, '77'])
  } finally { daftra.createInvoice = real }
})

test('"Turn on sync" makes an import connection a full one when the plan has CRM connectors', async () => {
  const api = await import('@/lib/integrations/api')
  Object.defineProperty(api, 'connectorAuth', { value: async () => ({ userId: USER, actualUserId: USER }) })
  const server = await import('@/lib/integrations/server')
  let crm = false
  Object.defineProperty(server, 'integrationGate', { value: async () => ({ features: { allow_crm_connectors: crm, allow_contact_import: true }, maxConnections: 5, usedConnections: 1 }) })
  const handler = (await import('@/pages/api/integrations/connections/[id]/index')).default
  const patch = async (body: Row) => {
    const out = { status: 200, json: {} as Row }
    await handler({ method: 'PATCH', body, query: { id: uuid(1) }, headers: {} } as unknown as NextApiRequest, { status(n: number) { out.status = n; return this }, json(d: Row) { out.json = d; return this }, setHeader() { return this } } as unknown as NextApiResponse)
    return out
  }
  tables.integration_connections = [connRow('zoho_crm', 'crm', { import_only: true })]
  assert.deepEqual([(await patch({ import_only: false })).status, tables.integration_connections[0].import_only], [403, true])
  crm = true
  assert.equal((await patch({ display_name: 'Zoho' })).status, 200)
  assert.equal(tables.integration_connections[0].import_only, true) // never by itself
  assert.deepEqual([(await patch({ import_only: false })).status, tables.integration_connections[0].import_only], [200, false])
  await patch({ import_only: true })
  assert.equal(tables.integration_connections[0].import_only, false)
})

test('Google Sheets: next run on the hour, daily at the hour it was planned for', async () => {
  const { nextRunAt } = await import('@/lib/automation-hooks/sheets-core')
  const next = (s: 'hourly' | 'daily', at: string, planned?: string) => nextRunAt(s, new Date(at), planned).toISOString().slice(0, 16)
  assert.equal(next('hourly', '2026-12-01T10:07:00Z'), '2026-12-01T11:00')
  assert.equal(next('hourly', '2026-12-01T10:55:00Z'), '2026-12-01T12:00') // not again five minutes later
  assert.equal(next('daily', '2026-12-01T06:27:00Z', '2026-12-01T06:00:00Z'), '2026-12-02T06:00')
  assert.equal(next('daily', '2026-12-01T15:30:00Z', '2026-12-02T06:00:00Z'), '2026-12-02T06:00') // run by hand in between
  assert.equal(next('daily', '2026-12-05T09:10:00Z', '2026-12-01T06:00:00Z'), '2026-12-06T06:00') // after days without a run
})

test('Google Sheets: what there is no time for stays due, and an unreadable plan changes nothing', async () => {
  const plan = await import('@/lib/channels/plan')
  let broken = false
  Object.defineProperty(plan, 'getChPlan', { value: async () => { if (broken) throw new Error('down'); return { features: { allow_google_sheets: true }, limits: { max_sheets_syncs: -1 } } } })
  const sheets = await import('@/lib/automation-hooks/sheets')
  const due = '2026-12-01T06:00:00.000Z'
  tables.sheets_sync_jobs = [1, 2].map(n => ({ id: uuid(n), user_id: USER, connection_id: uuid(9), dataset: 'contacts', spreadsheet_id: 's', sheet_name: 'C', schedule: 'daily', is_active: true, next_run_at: due, last_status: null, last_run_at: null, created_at: `2026-01-0${n}` }))
  broken = true
  assert.equal((await sheets.runDueJobs(new Date('2026-12-01T06:07:00Z'))).ran, 0)
  assert.ok(tables.sheets_sync_jobs.every(j => j.next_run_at === due))
  broken = false
  assert.equal((await sheets.runDueJobs(new Date('2026-12-01T06:07:00Z'), 1000)).ran, 1)
  assert.deepEqual(tables.sheets_sync_jobs.map(j => j.next_run_at === due), [false, true])
})
