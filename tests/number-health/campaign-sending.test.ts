// Starting and sending campaigns: node scripts/run-ts-tests.mjs tests/number-health
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '11111111-1111-4111-8111-111111111111'
const NUMBER = '22222222-2222-4222-8222-222222222222'
const CAMPAIGN = '33333333-3333-4333-8333-333333333333'
const contactId = (n: number) => `4444444${n}-4444-4444-8444-444444444444`
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

const tables: Record<string, Row[]> = {}
const down = new Set<string>()
let db: FakeDb, wa: Server, app: Server
let startCampaign: (req: unknown, res: unknown) => Promise<unknown>
let scheduler: (req: unknown, res: unknown) => Promise<unknown>
/** Messages the QR server was asked to send; `answer` is what it says. */
const sends: string[] = []
const texts: string[] = []
let answer: { status: number; body: unknown } | null = null
let duringSend: (() => void) | null = null
/** Campaigns the scheduler asked to start. */
const kicked: string[] = []

const listen = async (handler: Parameters<typeof createServer>[1]) => {
  const s = createServer(handler as never)
  await new Promise<void>(r => s.listen(0, '127.0.0.1', () => r()))
  return { server: s, url: `http://127.0.0.1:${(s.address() as { port: number }).port}` }
}

before(async () => {
  db = await startFakeDb(tables, {
    down,
    rpc: {
      increment_campaign_counters: args => {
        const c = tables.campaigns.find(x => x.id === args.p_campaign) as Record<string, number> | undefined
        for (const k of ['sent', 'failed', 'delivered', 'read']) if (c) c[`${k}_count`] = (c[`${k}_count`] || 0) + (Number(args[`p_${k}`]) || 0)
        return null
      },
      contact_variable_names: () => [{ name: 'city' }],
    },
  })
  const qr = await listen((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c }).on('end', () => {
      sends.push(JSON.parse(raw).to)
      texts.push(JSON.parse(raw).text)
      duringSend?.()
      const a = answer || { status: 200, body: { messageId: `wa-${sends.length}` } }
      res.writeHead(a.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(a.body))
    })
  })
  wa = qr.server
  const web = await listen((req, res) => { kicked.push(String(req.url).split('/').pop()!); res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}') })
  app = web.server
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'service-role-test', CRON_SECRET: 'cron-test', CAMPAIGN_SELF_CHAIN: '0',
    WA_WEB_SERVER_URL: qr.url, WA_WEB_SERVER_SECRET: 's', NEXT_PUBLIC_APP_URL: web.url,
  })
  startCampaign = (await import('../../pages/api/campaigns/[id]')).default as never
  scheduler = (await import('../../pages/api/campaigns/scheduler')).default as never
})
after(async () => { wa.close(); app.close(); await db.close() })

const campaign = (over: Row = {}): Row => ({
  id: CAMPAIGN, user_id: OWNER, instance_id: NUMBER, name: 'Spring', message: 'Hello {{name}}', media_url: null, contact_filter: { all: true },
  status: 'scheduled', scheduled_at: ago(1), started_at: null, updated_at: ago(1), created_at: ago(60), delay_seconds: 0.001,
  sent_count: 0, failed_count: 0, meta: {}, ...over,
})
beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  Object.assign(tables, {
    users: [{ id: OWNER, role: 'user', plan_id: 'pro', plan_expires_at: ago(-1e6), is_active: true, timezone: 'UTC' }],
    plans: [{ id: 'pro', name: 'Pro', max_messages: -1 }],
    whatsapp_instances: [{ id: NUMBER, user_id: OWNER, instance_type: 'wa_web', status: 'connected' }],
    contacts: [1, 2, 3].map(n => ({ id: contactId(n), user_id: OWNER, phone: `20100000000${n}`, name: `C${n}`, variables: {}, is_blocked: false, opted_out: false })),
    campaigns: [], messages: [], notifications: [], team_members: [], campaign_send_options: [], campaign_deferred_sends: [], campaign_ab_assignments: [],
    send_quality_settings: [], number_warmup_plans: [], system_settings: [],
  })
  down.clear(); sends.length = 0; texts.length = 0; kicked.length = 0; answer = null; duringSend = null
})

async function call(handler: typeof startCampaign, req: Row): Promise<{ status: number; body: Row }> {
  const out = { status: 200, body: {} as Row }
  const res = {
    setHeader: () => res, getHeader: () => undefined, end: () => res,
    status: (n: number) => { out.status = n; return res },
    json: (b: Row) => { out.body = b; return res },
  }
  await handler({ headers: { 'x-cron-secret': 'cron-test' }, cookies: {}, query: {}, body: {}, method: 'POST', ...req }, res)
  return out
}
const start = () => call(startCampaign, { query: { id: CAMPAIGN }, body: { action: 'start' } })
const tick = () => call(scheduler, {})
const row = () => tables.campaigns[0] as Row & { meta: Record<string, unknown> }

test('every contact of the audience gets the message once', async () => {
  tables.campaigns.push(campaign())
  duringSend = () => assert.equal(row().meta.sending_contact_id, contactId(sends.length), 'the contact is noted before its message goes out')
  const r = await start()
  assert.equal(r.body.done, true)
  assert.deepEqual(sends, ['201000000001', '201000000002', '201000000003'])
  assert.equal(row().status, 'completed')
  assert.equal(row().sent_count, 3)
  assert.equal(row().meta.sending_contact_id, null)
})

test('every recipient gets a short link of their own, the stored message keeps the plain one', async () => {
  tables.tracked_links = [{ id: 'l', user_id: OWNER, short_code: 'spring' }]
  tables.campaigns.push(campaign({ message: 'Hi {{name}}: https://waabek.com/l/spring' }))
  await start()
  assert.deepEqual(texts, [1, 2, 3].map(n => `Hi C${n}: https://waabek.com/l/spring?r=${contactId(n).replace(/-/g, '')}`))
  assert.deepEqual(tables.messages.map(m => m.content), [1, 2, 3].map(n => `Hi C${n}: https://waabek.com/l/spring`))
})

test('a contact whose send was cut off is reported as not confirmed and never gets a second message', async () => {
  tables.campaigns.push(campaign({ status: 'running', started_at: ago(5), sent_count: 1, meta: { rev: 4, run_id: 'dead', lock_until: ago(1), last_contact_id: contactId(1), offset: 1, sending_contact_id: contactId(2) } }))
  await start()
  assert.deepEqual(sends, ['201000000003'])
  const failed = tables.messages.filter(m => m.status === 'failed')
  assert.deepEqual(failed.map(m => [m.contact_id, (m.meta as Row).code]), [[contactId(2), 'not_confirmed']])
  assert.equal(row().status, 'completed')
  assert.equal(row().meta.offset, 3)
})

test('a cut-off send whose message is on record is not reported again', async () => {
  tables.campaigns.push(campaign({ status: 'running', started_at: ago(5), meta: { rev: 4, lock_until: ago(1), last_contact_id: contactId(1), offset: 1, sending_contact_id: contactId(2) } }))
  tables.messages.push({ id: 'm', user_id: OWNER, campaign_id: CAMPAIGN, contact_id: contactId(2), status: 'sent' })
  await start()
  assert.deepEqual(sends, ['201000000003'])
  assert.equal(tables.messages.filter(m => m.contact_id === contactId(2)).length, 1)
})

test('a number that drops out mid-way fails nobody: the campaign waits, is paused after 30 minutes and tells the owner', async () => {
  tables.campaigns.push(campaign())
  answer = { status: 400, body: { error: 'Instance not connected' } }
  const r = await start()
  assert.equal(r.body.code, 'waiting')
  assert.equal(row().status, 'running')
  assert.equal(row().meta.down_reason, 'disconnected')
  assert.equal(row().failed_count, 0)
  assert.equal(tables.messages.length, 0)

  await tick()
  assert.deepEqual(kicked, [CAMPAIGN], 'tried again')
  const first = row().meta.down_since
  await start()
  assert.equal(row().meta.down_since, first, 'the time since the first refusal counts on')

  row().meta = { ...row().meta, down_since: ago(31), lock_until: ago(1) }
  await tick()
  assert.equal(row().status, 'paused')
  assert.equal(row().meta.paused_reason, 'instance_disconnected')
  assert.deepEqual(tables.notifications.map(n => [n.user_id, n.code, n.link]), [[OWNER, 'campaign_number_down', `/dashboard/campaigns/${CAMPAIGN}`]])

  answer = null
  tables.whatsapp_instances[0].status = 'connected'
  const again = await call(startCampaign, { query: { id: CAMPAIGN }, body: { action: 'start' } })
  assert.equal(again.status, 409, 'the system never resumes a paused campaign')
})

test('a QR server that does not answer in time is not the same as one that cannot be reached', async () => {
  const { sendWAWebMessage } = await import('../../lib/wa-web')
  const { waWebErrorCode } = await import('../../lib/message-logs/reasons')
  const code = () => sendWAWebMessage({ instanceId: NUMBER, to: '201000000001', text: 'Hi', timeoutMs: 100 }).then(() => 'sent', e => waWebErrorCode(e.message))
  const silent = await listen(() => {})
  const url = process.env.WA_WEB_SERVER_URL
  process.env.WA_WEB_SERVER_URL = silent.url
  assert.equal(await code(), 'wa_web_timeout')
  silent.server.closeAllConnections()
  await new Promise(r => silent.server.close(r))
  assert.equal(await code(), 'wa_web_unreachable')
  process.env.WA_WEB_SERVER_URL = url
})

test('send rules that cannot be loaded: nothing is sent and the campaign is left as it is', async () => {
  tables.campaigns.push(campaign())
  const before = JSON.stringify(row())
  down.add('campaign_send_options')
  const r = await start()
  assert.equal(r.status, 500)
  assert.equal(r.body.code, 'gate_failed')
  assert.equal(JSON.stringify(row()), before)
  assert.deepEqual(sends, [])
})

test('parked recipients only: a campaign in its deferred phase never starts over with everybody', async () => {
  // Its options row could not be written: the campaign's own note of the phase counts.
  tables.campaigns.push(campaign({ started_at: ago(600), meta: { rev: 9, deferred_phase: true, last_contact_id: null, offset: 2 } }))
  tables.campaign_deferred_sends.push({ campaign_id: CAMPAIGN, contact_id: contactId(3), user_id: OWNER, not_before: ago(1), done_at: null })
  await start()
  assert.deepEqual(sends, ['201000000003'])
  assert.equal(row().status, 'completed')
  assert.ok(tables.campaign_deferred_sends[0].done_at)
})

test('a campaign without an audience, or with a blank nobody can fill, is paused instead of sent', async () => {
  for (const [over, reason] of [
    [{ contact_filter: {} }, 'audience_required'],
    [{ contact_filter: { tags: [] } }, 'audience_required'],
    [{ contact_filter: { segment_id: 's', conditions: [], operator: 'AND' } }, 'audience_required'],
    [{ message: 'Only {{amount}} until {{ date }}, {{city}}' }, 'open_placeholders'],
  ] as const) {
    tables.campaigns = [campaign(over)]
    tables.notifications = []
    const r = await start()
    assert.equal(r.status, 409)
    assert.equal(r.body.code, reason)
    assert.equal(row().status, 'paused')
    assert.equal(row().meta.paused_reason, reason)
    assert.deepEqual(tables.notifications.map(n => n.code), ['campaign_incomplete'])
  }
  assert.deepEqual(sends, [])
})

test('campaigns on a disconnected number never keep the others waiting', async () => {
  const other = '55555555-5555-4555-8555-555555555555'
  tables.whatsapp_instances = [{ id: NUMBER, user_id: OWNER, status: 'disconnected' }, { id: other, user_id: OWNER, status: 'connected' }]
  tables.campaigns = [
    ...Array.from({ length: 40 }, (_, i) => campaign({ id: `stuck-${i}`, scheduled_at: ago(100) })),
    campaign({ id: 'free-1', instance_id: other }), campaign({ id: 'free-2', instance_id: other, scheduled_at: ago(0) }),
  ]
  const r = await tick()
  assert.deepEqual(kicked, ['free-1'], 'one campaign per number')
  assert.equal(r.body.started, 1)
  assert.ok(tables.campaigns.slice(0, 40).every(c => c.status === 'scheduled' && (c.meta as Row).down_since))

  for (const c of tables.campaigns.slice(0, 40)) c.meta = { ...(c.meta as Row), down_since: ago(31) }
  await tick()
  assert.ok(tables.campaigns.slice(0, 40).every(c => c.status === 'paused' && (c.meta as Row).paused_reason === 'instance_disconnected'))
  assert.equal(tables.notifications.length, 40)
})

test('a text on an official number: as it is inside the 24-hour window, others only with an approved template', async () => {
  const wa = await import('../../lib/whatsapp')
  const out: string[] = []
  let approved = false
  Object.defineProperty(wa, 'getMessageTemplates', { configurable: true, value: async () => ({ data: [{ name: 'marketing_offer', language: 'ar', status: approved ? 'APPROVED' : 'PENDING', components: [{ type: 'BODY', text: 'Hello {{customer_name}}, {{offer_details}} Thank you' }] }] }) })
  Object.defineProperty(wa, 'sendTextMessage', { configurable: true, value: async (p: Row) => { out.push(`text ${p.to}: ${p.text}`); return { messages: [{ id: `t${out.length}` }] } } })
  Object.defineProperty(wa, 'sendTemplateMessage', { configurable: true, value: async (p: Row) => {
    out.push(`${p.templateName}/${p.languageCode} ${p.to}: ${((p.components as Row[])[0].parameters as Row[]).map(x => `${x.parameter_name}=${x.text}`).join(', ')}`)
    return { messages: [{ id: `m${out.length}` }] }
  } })
  tables.whatsapp_instances = [{ id: NUMBER, user_id: OWNER, instance_type: 'cloud_api', status: 'connected', waba_id: 'w', phone_number_id: 'p', access_token: 't' }]
  tables.contacts = tables.contacts.slice(0, 2)
  const wrote = { id: 'in', user_id: OWNER, instance_id: NUMBER, contact_id: contactId(1), direction: 'inbound', created_at: ago(30) }

  tables.messages = [wrote]
  tables.campaigns = [campaign()]
  await start()
  assert.deepEqual(out, ['text 201000000001: Hello C1'])
  assert.deepEqual(tables.messages.filter(m => m.status === 'failed').map(m => [m.contact_id, (m.meta as Row).code]), [[contactId(2), 'outside_window']])
  assert.equal(row().meta.reengagement_blocked, 1)

  approved = true
  out.length = 0
  tables.messages = [wrote]
  tables.campaigns = [campaign()]
  await start()
  assert.deepEqual(out, ['text 201000000001: Hello C1', 'marketing_offer/ar 201000000002: customer_name=C2, offer_details=Hello C2'])
  assert.equal(row().sent_count, 2)
})

test('a campaign more than two hours late is not started: its owner is asked', async () => {
  tables.campaigns = [
    campaign({ id: 'late', scheduled_at: ago(125) }),
    campaign({ id: 'resting', scheduled_at: ago(125), started_at: ago(2000), instance_id: 'n2' }),
    campaign({ id: 'pressed', scheduled_at: ago(125), meta: { start_now: true }, instance_id: 'n3' }),
  ]
  tables.whatsapp_instances.push(...['n2', 'n3'].map(id => ({ id, user_id: OWNER, status: 'connected' })))
  await tick()
  assert.deepEqual(kicked.sort(), ['pressed', 'resting'])
  assert.equal((tables.campaigns[0].meta as Row).paused_reason, 'late_start')
  assert.deepEqual(tables.notifications.map(n => n.code), ['campaign_late'])
})
