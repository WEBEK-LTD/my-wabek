import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import {
  TRIGGERS, TRIGGER_KEYS, ACTIONS, isTriggerKey, flattenEventData, hookLabel, hookSource, validTargetUrl,
  orderPayload, ticketPayload, appointmentPayload,
} from '../../lib/automation-hooks/catalog'
import {
  parseSpreadsheetId, cleanSheetName, columnLetter, quoteSheet, a1Range, cell, buildRows, COLUMNS, MAX_ROWS,
  nextRunAt, isDue, parseServiceAccount, jwtClaims, signServiceAccountJwt, validateJobInput, SHEETS_SCOPE,
} from '../../lib/automation-hooks/sheets-core'
import { readFileSync } from 'node:fs'
import path from 'node:path'

// lib/outgoing-webhooks.ts imports the database client: read its event list from the source.
const src = readFileSync(path.join(process.cwd(), 'lib/outgoing-webhooks.ts'), 'utf8')
const WEBHOOK_EVENTS = Array.from(src.slice(src.indexOf('WEBHOOK_EVENTS = ['), src.indexOf('] as const')).matchAll(/'([a-z_.]+)'/g)).map(m => m[1])

test('every trigger is an outgoing webhook event (one delivery system)', () => {
  for (const k of TRIGGER_KEYS) assert.ok((WEBHOOK_EVENTS as readonly string[]).includes(k), k)
  assert.equal(new Set(TRIGGER_KEYS).size, TRIGGER_KEYS.length)
  assert.ok(isTriggerKey('order.paid'))
  assert.ok(!isTriggerKey('campaign_completed')) // not offered to Zapier
  assert.ok(!isTriggerKey('nope'))
  for (const t of TRIGGERS) assert.ok(t.fields.includes('id'), t.key)
})

test('actions point at existing public endpoints with their scopes', () => {
  const byKey = Object.fromEntries(ACTIONS.map(a => [a.key, a]))
  assert.equal(byKey.send_message.path, '/api/v1/send')
  assert.equal(byKey.send_message.scope, 'send')
  assert.equal(byKey.upsert_contact.path, '/api/v1/contacts')
  assert.equal(byKey.create_deal.path, '/api/v1/crm/deals')
  assert.equal(byKey.create_task.path, '/api/v1/crm/tasks')
  for (const a of ACTIONS) assert.ok(a.fields.some(f => f.required), a.key)
})

test('flattenEventData: nested record spread, nested objects as a__b, id always set', () => {
  const f = flattenEventData('deal.stage_changed', {
    deal: { id: 'd1', title: 'Big', value: 10, contact: { id: 'c1', name: 'Sara' } },
    from_stage: { id: 's1', name: 'New' }, to_stage: { id: 's2', name: 'Won' },
  })
  assert.equal(f.id, 'd1')
  assert.equal(f.title, 'Big')
  assert.equal(f.contact__name, 'Sara')
  assert.equal(f.from_stage__name, 'New')
  assert.equal(f.to_stage__id, 's2')
  assert.equal(f.deal, undefined)
  const c = flattenEventData('contact_created', { contact_id: 'c9', phone: '966500000000', tags: ['vip'] })
  assert.equal(c.id, 'c9')
  assert.deepEqual(c.tags, ['vip'])
  const o = flattenEventData('opt_out', { phone: '1', created_at: 'x' }, 'fallback')
  assert.equal(o.id, 'fallback')
})

test('payload builders keep only public fields and numbers as numbers', () => {
  const o = orderPayload({ id: 'o1', number: 7, total: '12.500', amount_paid: '12.5', secret_thing: 'x', payment_status: 'paid' })
  assert.equal(o.order.total, 12.5)
  assert.equal((o.order as Record<string, unknown>).secret_thing, undefined)
  const t = ticketPayload({ id: 't1', number: 3, subject: 'Help', user_id: 'owner' })
  assert.equal((t.ticket as Record<string, unknown>).user_id, undefined)
  const a = appointmentPayload({ id: 'a1', manage_token: 'tok', price: '50', starts_at: '2026-01-01T10:00:00Z' })
  assert.equal((a.appointment as Record<string, unknown>).manage_token, undefined)
  assert.equal(a.appointment.price, 50)
  assert.equal(flattenEventData('appointment.booked', a).id, 'a1')
})

test('hook labels, sources and target URLs', () => {
  assert.equal(hookSource('zapier'), 'zapier')
  assert.equal(hookSource('x'), 'rest_hook')
  assert.equal(hookLabel('make', 'order.paid'), 'Make · order.paid')
  assert.equal(hookLabel('zapier', 'x', ' My\nZap '), 'Zapier · My Zap')
  assert.equal(validTargetUrl('http://hooks.zapier.com/x'), null)
  assert.equal(validTargetUrl('https://user:pw@hooks.zapier.com/x'), null)
  assert.equal(validTargetUrl('https://hooks.zapier.com/hooks/standard/1/abc'), 'https://hooks.zapier.com/hooks/standard/1/abc')
  assert.equal(validTargetUrl(42), null)
})

test('spreadsheet ids and tab names', () => {
  const id = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
  assert.equal(parseSpreadsheetId(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`), id)
  assert.equal(parseSpreadsheetId(id), id)
  assert.equal(parseSpreadsheetId('short'), null)
  assert.equal(parseSpreadsheetId('https://evil.com/?x=1'), null)
  assert.equal(cleanSheetName(' Contacts [2026]/A ') , 'Contacts 2026A')
  assert.equal(cleanSheetName('   '), null)
})

test('A1 math and quoting', () => {
  assert.equal(columnLetter(1), 'A')
  assert.equal(columnLetter(26), 'Z')
  assert.equal(columnLetter(27), 'AA')
  assert.equal(columnLetter(52), 'AZ')
  assert.equal(columnLetter(703), 'AAA')
  assert.throws(() => columnLetter(0))
  assert.equal(quoteSheet("Bob's"), "'Bob''s'")
  assert.equal(a1Range('Deals', 12, 101), "'Deals'!A1:L101")
  assert.equal(a1Range('X', 0, 0), "'X'!A1:A1")
})

test('cells: formula injection escaped, types kept', () => {
  assert.equal(cell('=HYPERLINK("http://x")'), `'=HYPERLINK("http://x")`)
  assert.equal(cell('+966500000000'), "'+966500000000")
  assert.equal(cell('-1'), "'-1")
  assert.equal(cell('@SUM(A1)'), "'@SUM(A1)")
  assert.equal(cell('\t=1'), "'\t=1")
  assert.equal(cell('Sara'), 'Sara')
  assert.equal(cell(5), 5)
  assert.equal(cell(NaN), '')
  assert.equal(cell(true), true)
  assert.equal(cell(null), '')
  assert.equal(cell(['a', '=b']), 'a, =b')
  assert.equal(cell(['=a']), "'=a")
})

test('buildRows: header + rows, numeric columns as numbers, capped', () => {
  const rows = buildRows('deals', [{ id: 'd', title: '=cmd', value: '12.50', currency: 'SAR', status: 'open', stage: 'New' }])
  assert.deepEqual(rows[0], COLUMNS.deals.map(c => c.header))
  assert.equal(rows[1][1], "'=cmd")
  assert.equal(rows[1][2], 12.5)
  assert.equal(rows[1].length, COLUMNS.deals.length)
  const many = Array.from({ length: MAX_ROWS + 5 }, (_, i) => ({ id: String(i) }))
  assert.equal(buildRows('contacts', many).length, MAX_ROWS + 1)
  assert.equal(buildRows('orders', [{ total: 'abc' }])[1][6], 'abc')
})

test('schedule math', () => {
  const now = new Date('2026-12-11T10:00:00Z')
  assert.equal(nextRunAt('hourly', now).toISOString(), '2026-12-11T11:00:00.000Z')
  assert.equal(nextRunAt('daily', now).toISOString(), '2026-12-12T10:00:00.000Z')
  assert.equal(isDue({ is_active: true, next_run_at: null }, now), true)
  assert.equal(isDue({ is_active: false, next_run_at: null }, now), false)
  assert.equal(isDue({ is_active: true, next_run_at: '2026-12-11T10:00:00Z' }, now), true)
  assert.equal(isDue({ is_active: true, next_run_at: '2026-12-11T10:00:01Z' }, now), false)
  assert.equal(isDue({ is_active: true, next_run_at: null, last_status: 'running', last_run_at: '2026-12-11T09:50:00Z' }, now), false)
  assert.equal(isDue({ is_active: true, next_run_at: null, last_status: 'running', last_run_at: '2026-12-11T09:00:00Z' }, now), true)
})

test('job input validation', () => {
  const ok = validateJobInput({
    name: ' Daily contacts ', dataset: 'contacts', spreadsheet: 'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit',
    sheet_name: 'Contacts', schedule: 'daily', connection_id: '7f2d3e4a-1111-4222-8333-944455556666',
  }, false)
  assert.ok(ok.ok)
  if (ok.ok) { assert.equal(ok.values.name, 'Daily contacts'); assert.equal(ok.values.spreadsheet_id, '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms') }
  assert.deepEqual(validateJobInput({ dataset: 'users' }, true), { ok: false, field: 'dataset' })
  assert.deepEqual(validateJobInput({ schedule: 'weekly' }, true), { ok: false, field: 'schedule' })
  assert.deepEqual(validateJobInput({}, false), { ok: false, field: 'name' })
  assert.deepEqual(validateJobInput({ is_active: 'yes' }, true), { ok: false, field: 'is_active' })
  const partial = validateJobInput({ is_active: false }, true)
  assert.ok(partial.ok && partial.values.is_active === false && partial.values.name === undefined)
})

test('service account: parsing, claims and an RS256 signature that verifies', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const key = { type: 'service_account', project_id: 'p', client_email: 'sync@p.iam.gserviceaccount.com', private_key: pem, token_uri: 'https://oauth2.googleapis.com/token' }
  const sa = parseServiceAccount(JSON.stringify(key))
  assert.ok(sa)
  assert.equal(parseServiceAccount({ ...key, type: 'user' }), null)
  assert.equal(parseServiceAccount({ ...key, token_uri: 'https://evil.example/token' }), null)
  assert.equal(parseServiceAccount({ ...key, client_email: 'me@gmail.com' }), null)
  assert.equal(parseServiceAccount('{not json'), null)
  assert.deepEqual(jwtClaims(sa!, SHEETS_SCOPE, 1000), { iss: key.client_email, scope: SHEETS_SCOPE, aud: key.token_uri, iat: 1000, exp: 4600 })
  const jwt = signServiceAccountJwt(sa!, SHEETS_SCOPE, 1000)
  const [h, p, s] = jwt.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString()), { alg: 'RS256', typ: 'JWT' })
  assert.equal(JSON.parse(Buffer.from(p, 'base64url').toString()).iss, key.client_email)
  const v = createVerify('RSA-SHA256'); v.update(`${h}.${p}`)
  assert.ok(v.verify(publicKey, Buffer.from(s, 'base64url')))
})
