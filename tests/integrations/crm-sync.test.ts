// Store / CRM connectors: names in the CRM stay, long reads go on where they
// stopped, one bad record or one refused request does not stop a connection.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const USER = '11111111-1111-4111-8111-111111111111'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tables: Record<string, Row[]> = {}
let db: FakeDb
let engine: typeof import('@/lib/integrations/engine')
let server: typeof import('@/lib/integrations/server')
let providers: typeof import('@/lib/integrations/providers')
let types: typeof import('@/lib/integrations/types')
let conn: import('@/lib/integrations/server').ConnectionRow
type Ctx = import('@/lib/integrations/types').ConnectorContext

function reset(provider: string, category: string) {
  for (const k of Object.keys(tables)) delete tables[k]
  const row = {
    id: uuid(1), user_id: USER, provider, category, status: 'connected', display_name: 'Shop', external_account_id: 'a', credentials: {}, settings: {},
    webhook_token: 't', import_only: false, sync_cursor: {}, last_sync_at: null, last_webhook_at: null, last_error: null, last_error_at: null,
  }
  Object.assign(tables, {
    users: [{ id: USER, plan_id: 'p', plans: { id: 'p', max_contacts: '-1' }, subscription_status: 'active', language: 'en' }], plans: [{ id: 'p', max_contacts: '-1' }],
    integration_connections: [row], integration_records: [], integration_events: [], contacts: [], notifications: [], zapier_hooks: [], webhook_deliveries: [],
    platform_settings: [], team_members: [],
  })
  conn = { ...row } as never
}
const saved = () => tables.integration_connections[0] as unknown as typeof conn
const again = () => { conn = JSON.parse(JSON.stringify(saved())) }
const person = (n: number) => ({ externalId: String(n), name: `P${n}`, phone: `20100${String(n).padStart(7, '0')}` })

before(async () => {
  db = await startFakeDb(tables, { or: true, unique: { contacts: ['user_id', 'phone'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret'
  engine = await import('@/lib/integrations/engine')
  server = await import('@/lib/integrations/server')
  providers = await import('@/lib/integrations/providers')
  types = await import('@/lib/integrations/types')
})
after(() => db.close())
beforeEach(() => reset('odoo', 'crm'))

// ── Providers ───────────────────────────────────────────────────────────────

type Partner = Record<string, unknown> & { id: number }
/** Enough of Odoo's res.partner for the contact sync. */
function odoo(partners: Partner[], opts: { mobile?: boolean } = {}) {
  const writes: Array<{ id: number; vals: Row }> = []
  const cond = (p: Partner, [f, op, v]: [string, string, unknown]) => {
    if (op === '=') return p[f] === v
    if (op === '=ilike') return String(p[f] || '').toLowerCase() === String(v).toLowerCase()
    return new RegExp(String(v).split('%').join('.*')).test(String(p[f] || ''))
  }
  const ctx: Ctx = {
    credentials: { api_key: 'k', uid: '2' }, settings: { url: 'https://x.odoo.com', database: 'x', username: 'u' },
    http: (async (req: { json: { params: { args: unknown[] } } }) => {
      const [, , , , method, args] = req.json.params.args as [string, number, string, string, string, unknown[]]
      let result: unknown
      if (method === 'fields_get') result = opts.mobile === false ? {} : { mobile: { type: 'char' } }
      else if (method === 'search_read') {
        const domain = args[0] as unknown[]
        const list = domain.filter(Array.isArray) as [string, string, unknown][]
        result = partners.filter(p => (domain[0] === '|' ? list.some(c => cond(p, c)) : list.every(c => cond(p, c))))
      } else if (method === 'write') { const id = (args[0] as number[])[0]; writes.push({ id, vals: args[1] as Row }); result = true }
      else { const id = 900 + partners.length; partners.push({ id, ...(args[0] as Row) }); result = id }
      return { status: 200, ok: true, headers: {}, data: { result }, text: '' }
    }) as never,
  }
  return { ctx, writes, partners }
}

test('Odoo: the partner keeps its name, also when its number is written with spaces', async () => {
  const o = odoo([{ id: 7, name: 'Ahmed Mohamed Trading Co', mobile: '+20 100 123 4567', phone: false, email: false }])
  const r = await providers.CRM_CONNECTORS.odoo!.upsertContact(o.ctx, { externalId: '', name: 'Abu Hamza', phone: '201001234567', email: 'a@x.com' })
  assert.equal(r.externalId, '7')
  assert.equal(o.partners.length, 1)
  assert.deepEqual(o.writes, [{ id: 7, vals: { email: 'a@x.com' } }])
})

test('Odoo: a partner that only has a number for a name gets the real one; the stored id is used', async () => {
  const o = odoo([{ id: 7, name: '+20 100 123 4567', phone: '1', mobile: false, email: 'old@x.com' }])
  await providers.CRM_CONNECTORS.odoo!.upsertContact(o.ctx, { externalId: '7', name: 'Mona', phone: '201001234567', email: 'new@x.com' })
  assert.deepEqual(o.writes[0].vals, { name: 'Mona' })
  await providers.CRM_CONNECTORS.odoo!.upsertContact(o.ctx, { externalId: '7', name: '', phone: '201001234567', email: 'new@x.com' }, { newEmail: true })
  assert.deepEqual(o.writes[1].vals, { email: 'new@x.com' })
})

test('Odoo without a mobile field: the number goes to phone', async () => {
  const o = odoo([], { mobile: false })
  await providers.CRM_CONNECTORS.odoo!.upsertContact(o.ctx, { externalId: '', name: 'Mona', phone: '201001234567' })
  assert.deepEqual({ ...o.partners[0], id: 0 }, { id: 0, name: 'Mona', phone: '+201001234567' })
})

test('Odoo: no right to one model is not a refused key', async () => {
  const answer = (name: string) => ({ ...odoo([]).ctx, http: (async () => ({ status: 200, ok: true, headers: {}, text: '', data: { error: { data: { name, message: 'You are not allowed to access this' } } } })) as never })
  const code = (name: string) => providers.CRM_CONNECTORS.odoo!.listWonDeals!(answer(name), null).then(() => '', e => e.code)
  assert.equal(await code('odoo.exceptions.AccessError'), 'forbidden')
  assert.equal(await code('odoo.exceptions.AccessDenied'), 'auth_failed')
})

test('Zoho: an existing contact keeps its name and gets what it lacks', async () => {
  const sent: Array<{ method?: string; url: string; json?: { data: Row[] } }> = []
  const ctx: Ctx = { credentials: { access_token: 'T' }, settings: {}, http: (async (req: { method?: string; url: string; json?: { data: Row[] } }) => {
    sent.push(req)
    const data = req.method === 'PUT' ? [{ status: 'success', details: { id: '55' } }] : [{ id: '55', Full_Name: 'Sara Trading', Last_Name: 'Trading', Mobile: '+966 50 123 4567' }]
    return { status: 200, ok: true, headers: {}, text: '', data: { data } }
  }) as never }
  assert.equal((await providers.CRM_CONNECTORS.zoho_crm!.upsertContact(ctx, { externalId: '', name: 'Soso', phone: '966501234567', email: 's@x.com' })).externalId, '55')
  assert.deepEqual(sent[1].json, { data: [{ Email: 's@x.com' }] })
})

test('a token refused before its time is renewed once and the request sent again', async () => {
  const { retryWithNewToken } = await import('@/lib/integrations/providers/_oauth')
  const seen: string[] = []
  const base = (async (req: { headers: Record<string, string> }) => { seen.push(req.headers.Authorization); const ok = req.headers.Authorization === 'Bearer NEW'; return { status: ok ? 200 : 401, ok, headers: {}, data: {}, text: '' } }) as never
  const ctx = { credentials: { access_token: 'OLD', refresh_token: 'R' }, settings: {}, oauthClient: { clientId: 'c', clientSecret: 's' } } as unknown as Ctx
  const spec = { scopes: [], refresh: async () => ({ access_token: 'NEW' }) } as never
  const http = retryWithNewToken(base, () => ctx, spec)
  assert.equal((await http({ url: 'https://x', headers: { Authorization: 'Bearer OLD' } })).status, 200)
  assert.deepEqual(seen, ['Bearer OLD', 'Bearer NEW'])
})

// ── Engine ──────────────────────────────────────────────────────────────────

test('import: goes on inside the page where the time ended, and passes over a list it may not read', async () => {
  reset('shopify', 'store')
  const loads: Array<string | null> = []
  const store = providers.STORE_CONNECTORS.shopify!
  const people = Array.from({ length: 12 }, (_, i) => person(i + 1))
  store.listCustomers = async (_c, cursor) => { loads.push(cursor || null); return cursor ? { items: people.slice(10), next: null } : { items: people.slice(0, 10), next: 'P2' } }
  store.listOrders = async () => { throw new types.ConnectorError('forbidden', 'Shopify orders failed (HTTP 403)', 403) }
  store.listProducts = async () => ({ items: [{ externalId: 'x', name: 'X' } as never], next: null })

  const first = await engine.runImportStep((await import('@/lib/supabase')).supabaseAdmin(), conn, 0)
  assert.deepEqual([first.imported, first.done], [0, false], 'no time, nothing read')
  const now = Date.now
  let clock = 0
  Date.now = () => now() + clock
  try {
    store.listCustomers = async (_c, cursor) => { loads.push(cursor || null); clock += 6000; return cursor ? { items: people.slice(10), next: null } : { items: people.slice(0, 10), next: 'P2' } }
    const admin = (await import('@/lib/supabase')).supabaseAdmin()
    const a = await engine.runImportStep(admin, conn, 5000)
    assert.equal(a.imported, 5, 'one group, then the time is over')
    assert.deepEqual([saved().sync_cursor.import.cursor, saved().sync_cursor.import.skip], [null, 5])
    again()
    const b = await engine.runImportStep(admin, conn, 5000)
    assert.equal(b.imported, 5)
    assert.deepEqual([saved().sync_cursor.import.cursor, saved().sync_cursor.import.skip], ['P2', 0])
    clock = 0
    again()
    const c = await engine.runImportStep(admin, conn, 60_000)
    assert.deepEqual([c.imported, c.done, c.refused], [3, true, ['orders']])
  } finally { Date.now = now }
  assert.equal(tables.contacts.length, 12)
  assert.equal(saved().status, 'connected')
  assert.match(String(saved().last_error), /403/)
  assert.equal(tables.notifications.length, 0)
})

test('CRM push: a rejected contact is noted and passed over, contacts with one shared time all go out', async () => {
  const at = '2026-01-01T00:00:00+00:00'
  tables.contacts = Array.from({ length: 7 }, (_, i) => ({ id: uuid(100 + i), user_id: USER, phone: person(i + 1).phone, name: `P${i + 1}`, email: null, tags: [], updated_at: at }))
  const got: string[] = []
  const crm = providers.CRM_CONNECTORS.odoo!
  crm.upsertContact = async (_c, c) => { if (c.name === 'P2') throw new types.ConnectorError('provider_error', 'Odoo create failed', 400, 'bad email'); got.push(c.name); return { externalId: `e${c.name}` } }
  crm.listContacts = async () => ({ items: [person(50)], next: null })
  crm.listWonDeals = async () => []
  const admin = (await import('@/lib/supabase')).supabaseAdmin()
  assert.equal(await engine.pushContactsToCrm(admin, conn, 3), 2)
  again()
  const r = await engine.syncCrm(admin, conn, 8000, 50)
  assert.deepEqual([r.pushed, r.pulled], [4, 1])
  assert.deepEqual(got, ['P1', 'P3', 'P4', 'P5', 'P6', 'P7'])
  assert.ok(tables.integration_events.some(e => e.event === 'contact.push' && e.status === 'error' && /bad email/.test(String(e.detail))))
  // What came from the CRM is not sent straight back.
  again()
  assert.equal((await engine.syncCrm(admin, conn, 8000, 50)).pushed, 0)
  assert.ok(saved().sync_cursor.pull_since)
})

test('CRM pull: the starting time moves only when the last page was read', async () => {
  const crm = providers.CRM_CONNECTORS.odoo!
  const asked: Array<[string | null, string | null]> = []
  let clock = 0
  const now = Date.now
  Date.now = () => now() + clock
  conn.sync_cursor = { pull_since: '2026-01-01T00:00:00.000Z' }
  crm.listContacts = async (_c, cursor, since) => { asked.push([cursor || null, since || null]); clock += 6000; return cursor ? { items: [person(3)], next: null } : { items: [person(1), person(2)], next: 'P2' } }
  const admin = (await import('@/lib/supabase')).supabaseAdmin()
  try {
    assert.equal(await engine.pullContactsFromCrm(admin, conn, 5000), 2)
    assert.equal(saved().sync_cursor.pull_since, '2026-01-01T00:00:00.000Z')
    again()
    assert.equal(await engine.pullContactsFromCrm(admin, conn, 5000), 1)
  } finally { Date.now = now }
  assert.deepEqual(asked, [[null, '2026-01-01T00:00:00.000Z'], ['P2', '2026-01-01T00:00:00.000Z']])
  assert.ok(String(saved().sync_cursor.pull_since) > '2026-06')
})

test('refused keys: the account is told once, messages go on, and the hourly check brings the connection back', async () => {
  const admin = (await import('@/lib/supabase')).supabaseAdmin()
  const refused = new types.ConnectorError('auth_failed', 'Odoo login failed', 401)
  await server.markError(admin, conn, refused)
  await server.markError(admin, conn, refused)
  assert.equal(saved().status, 'error')
  assert.equal(tables.notifications.length, 1)
  assert.equal(tables.notifications[0].code, 'connector_refused')
  let calls = 0
  providers.CRM_CONNECTORS.odoo!.verify = async () => { calls++; return { accountId: 'a', accountName: 'A' } }
  assert.equal(await engine.retryRefused(admin), 0, 'not before an hour')
  saved().last_error_at = new Date(Date.now() - 2 * 3600_000).toISOString()
  assert.equal(await engine.retryRefused(admin), 1)
  assert.deepEqual([calls, saved().status, saved().last_error], [1, 'connected', null])
})
