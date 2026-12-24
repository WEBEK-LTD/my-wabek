// Sending outside the 24-hour window with the account's own templates, reading
// a long template list from Meta, and the API of the settings card.
// (One file: lib/supabase.ts keeps the address of the first fake database.)
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { FakeDb, Row } from '../governance/fake-postgrest'
import type { PermGroup } from '../../lib/team-permissions'
import { AREAS, kindsOf, type Area } from '../../lib/wa-message-kinds'
import { MEMBER, NUMBER, OTHER, OWNER, PHONE, call, member, meta, number, start, tables, template, wrote, type Answer } from './fake-meta'

let db: FakeDb
let wa: typeof import('../../lib/whatsapp')
let smart: typeof import('../../lib/wa-smart-send')

before(async () => {
  db = await start()
  wa = await import('../../lib/whatsapp')
  smart = await import('../../lib/wa-smart-send')
})
after(async () => { await db.close() })
beforeEach(() => {
  tables.whatsapp_instances = [number()]
  tables.wa_message_templates = []
  tables.team_member_instances = []
  meta.templates = {}
  meta.broken.clear()
  meta.sent = []
  meta.asked = []
  wrote(48)
})

const choose = (p: Row) => { tables.wa_message_templates = [{ user_id: OWNER, language: 'en', variables: null, ...p }] }
const onTheWay = { kind: 'delivery_on_the_way' as const, params: ['Sara', '#7', 'Omar', 'https://example.com/t/1'] }
const send = (more: Partial<Parameters<typeof smart.smartSend>[0]> = {}) => smart.smartSend({
  userId: OWNER, instanceId: NUMBER, phoneNumberId: 'pn1', accessToken: 'token1', to: PHONE, text: 'Your order is on the way.', source: 'notification', ...more,
})
/** What Meta was asked to send: [name, language, body values]. */
const sentTemplate = (i = 0) => {
  const t = (meta.sent[i] as any).template
  return [t.name, t.language.code, t.components.find((c: any) => c.type === 'body')?.parameters.map((p: any) => p.text) || []]
}

test('outside the window: nothing is sent while the account has no template for the message', async () => {
  for (const more of [{}, { messageKind: onTheWay }]) {
    const r = await send(more)
    assert.deepEqual([r.error, r.errorCode, r.messageId], ['outside_window', 'outside_window', null])
  }
  // Another account's choice is never used.
  tables.wa_message_templates = [{ user_id: OTHER, kind: 'delivery_on_the_way', template_name: 'theirs', language: 'en', variables: null }]
  assert.equal((await send({ messageKind: onTheWay })).error, 'outside_window')
  assert.equal(meta.sent.length, 0)
})

test('outside the window: the account’s template is filled in order and stored with the text', async () => {
  choose({ kind: 'delivery_on_the_way', template_name: 'order_on_the_way', language: 'ar', variables: ['1', '2', '3'] })
  const r = await send({ messageKind: { ...onTheWay, params: ['', 'Order\n#7', '', 'https://example.com/t/1'] } })
  assert.equal(r.error, undefined)
  assert.equal(r.templateUsed, 'order_on_the_way')
  // Three variables: three values. No name → a word in the template's language, anything else empty → "-".
  assert.deepEqual(sentTemplate(), ['order_on_the_way', 'ar', ['عميلنا العزيز', 'Order - #7', '-']])
  const row = tables.messages.find(m => m.wa_message_id === r.messageId)!
  assert.equal(row.content, 'Your order is on the way.')
  assert.equal((row.meta as Row).template, 'order_on_the_way')
})

test('outside the window: named variables, a name typed by hand, a code', async () => {
  choose({ kind: 'delivery_on_the_way', template_name: 'named', variables: ['customer_name', 'order_no'] })
  await send({ messageKind: onTheWay })
  assert.deepEqual((meta.sent[0] as any).template.components, [{ type: 'body', parameters: [{ type: 'text', parameter_name: 'customer_name', text: 'Sara' }, { type: 'text', parameter_name: 'order_no', text: '#7' }] }])

  choose({ kind: 'delivery_on_the_way', template_name: 'typed' })
  await send({ messageKind: onTheWay })
  assert.deepEqual(sentTemplate(1), ['typed', 'en', onTheWay.params])

  choose({ kind: 'delivery_code', template_name: 'my_code', variables: ['1'] })
  await send({ messageKind: { kind: 'delivery_code', params: ['0481'] } })
  assert.deepEqual((meta.sent[2] as any).template.components, [
    { type: 'body', parameters: [{ type: 'text', text: '0481' }] },
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '0481' }] },
  ])
})

test('inside the window the text is sent, and a template chosen by the caller wins', async () => {
  choose({ kind: 'delivery_on_the_way', template_name: 'order_on_the_way' })
  await send({ messageKind: onTheWay, templateNameOverride: 'callers', templateLanguage: 'en' })
  assert.equal(sentTemplate()[0], 'callers')
  wrote(1)
  const r = await send({ messageKind: onTheWay })
  assert.equal(r.method, 'text')
  assert.equal((meta.sent[1] as any).text.body, 'Your order is on the way.')
})

test('the senders of commerce, support and appointments pass the kind on', async () => {
  choose({ kind: 'delivery_on_the_way', template_name: 'order_on_the_way' })
  const { supabaseAdmin } = await import('../../lib/supabase')
  const { sendText, sendImage } = await import('../../lib/commerce/messaging')
  const { sendCrmText } = await import('../../lib/crm-support/messaging')
  const { sendCustomerText, sendCustomerImage } = await import('../../lib/appointments/messaging')
  const p = { userId: OWNER, phone: PHONE, messageKind: onTheWay }
  const instance = tables.whatsapp_instances[0] as never
  const results = [
    await sendText({ ...p, text: 'x' }),
    await sendImage({ ...p, imageUrl: 'https://example.com/i.png', caption: 'x' }),
    await sendCrmText({ ownerId: OWNER, to: PHONE, text: 'x', messageKind: onTheWay }),
    await sendCustomerText({ ...p, db: supabaseAdmin(), instance, text: 'x' }),
    await sendCustomerImage({ ...p, db: supabaseAdmin(), instance, imageUrl: 'https://example.com/i.png', caption: 'x' }),
  ]
  assert.deepEqual(results.map(r => r.ok), [true, true, true, true, true])
  assert.deepEqual(meta.sent.map((_, i) => sentTemplate(i)[0]), Array(5).fill('order_on_the_way'))
  // Without a kind they stay inside the window, as before.
  assert.equal((await sendText({ userId: OWNER, phone: PHONE, text: 'x' })).error, 'outside_window')
  assert.equal((await sendImage({ userId: OWNER, phone: PHONE, imageUrl: 'https://example.com/i.png', caption: 'x' })).error, 'outside_window')
  assert.equal(meta.sent.length, 5)
})

test('a database without the table behaves as if nothing was chosen', async () => {
  const saved = tables.wa_message_templates
  delete tables.wa_message_templates
  try { assert.equal((await send({ messageKind: onTheWay })).error, 'outside_window') } finally { tables.wa_message_templates = saved }
})

test('every template is cleaned where the request is built; other values stay as they are', async () => {
  const image = { type: 'image', image: { link: 'https://example.com/a.png' } }
  const money = { type: 'currency', currency: { fallback_value: '10\nSAR', code: 'SAR', amount_1000: 10000 } }
  await wa.sendTemplateMessage({
    phoneNumberId: 'pn1', accessToken: 'token1', to: PHONE, templateName: 't', languageCode: 'en',
    components: [
      { type: 'header', parameters: [image] },
      { type: 'HEADER', parameters: [{ type: 'text', text: 'x'.repeat(80) }] },
      { type: 'body', parameters: [{ type: 'text', text: 'line one\nline two' }, { type: 'text', parameter_name: 'n', text: '' }, money] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'a/b?c=1' }] },
      { type: 'button', sub_type: 'copy_code', index: '1', parameters: [{ type: 'coupon_code', coupon_code: 'SAVE 10' }] },
    ],
  })
  assert.deepEqual((meta.sent[0] as any).template.components, [
    { type: 'header', parameters: [image] },
    { type: 'HEADER', parameters: [{ type: 'text', text: `${'x'.repeat(59)}…` }] },
    { type: 'body', parameters: [{ type: 'text', text: 'line one - line two' }, { type: 'text', parameter_name: 'n', text: '-' }, money] },
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'a/b?c=1' }] },
    { type: 'button', sub_type: 'copy_code', index: '1', parameters: [{ type: 'coupon_code', coupon_code: 'SAVE 10' }] },
  ])
})

const many = (n: number) => Array.from({ length: n }, (_, i) => template(`promo_${i + 1}`, 'Hello {{1}}'))

test('Meta’s template list is read to the end, at most 20 pages', async () => {
  meta.templates.waba1 = many(250)
  const all = await wa.getMessageTemplates('waba1', 'token1')
  assert.deepEqual([all.data.length, (all.data[249] as Row).name, all.complete], [250, 'promo_250', true])
  assert.deepEqual(meta.asked.map(a => [a.limit, a.after]), [[100, 0], [100, '100'], [100, '200']])
  meta.templates.waba1 = many(2500)
  meta.asked = []
  const some = await wa.getMessageTemplates('waba1', 'token1')
  assert.deepEqual([some.data.length, some.complete, meta.asked.length], [2000, false, 20])
})

test('more templates than one page: the inbox lists all of them and sends any of them', async () => {
  meta.templates.waba1 = many(250)
  const list = await call((await import('../../pages/api/whatsapp/templates')).default, { query: { instance_id: NUMBER } })
  assert.equal(list.body.templates.length, 250)

  const chatSend = (await import('../../pages/api/whatsapp/chat-send')).default
  const post = (name: string) => call(chatSend, { method: 'POST', body: { to: PHONE, instance_id: NUMBER, template: { name, language: 'en', params: ['Sara'] } } })
  meta.asked = []
  const sent = await post('promo_230')
  assert.deepEqual([sent.status, sent.body.content], [200, 'Hello Sara'])
  assert.deepEqual(sentTemplate(), ['promo_230', 'en', ['Sara']])
  assert.equal(meta.asked.length, 1, 'asked by name, not page by page')
  // Meta also returns names that only contain it: these do not count.
  const partial = await post('romo_230')
  assert.deepEqual([partial.status, partial.body.code], [400, 'template_not_approved'])
})

// ── /api/whatsapp/message-templates ──────────────────────────────────────────

const api = async (area: string, p: { as?: string; method?: string; kinds?: unknown } = {}): Promise<Answer> =>
  call((await import('../../pages/api/whatsapp/message-templates')).default, { as: p.as, method: p.method || (p.kinds ? 'PUT' : 'GET'), query: { area }, body: p.kinds ? { kinds: p.kinds } : undefined })
const saved = (user = OWNER) => tables.wa_message_templates.filter(r => r.user_id === user).map(r => [r.kind, r.template_name, r.language, r.variables]).sort()

test('settings card: hidden without an official number, and Meta is not asked', async () => {
  tables.whatsapp_instances = [number({ instance_type: 'wa_web', waba_id: null }), number({ id: 'x', user_id: OTHER })]
  const r = await api('delivery')
  assert.deepEqual([r.status, r.body.needed, r.body.templates, r.body.error, r.body.partial], [200, false, [], null, false])
  assert.equal(meta.asked.length, 0)
  assert.deepEqual([(await api('nope')).body.code, (await api('delivery', { method: 'POST' })).status], ['invalid_area', 405])
})

test('settings card: the approved templates of all connected official numbers', async () => {
  tables.whatsapp_instances = [
    number(), number({ id: 'n2', phone_number: '202222222222', waba_id: 'waba2' }), number({ id: 'n3', phone_number: '203333333333' }),
    number({ id: 'n4', waba_id: 'waba4', status: 'disconnected' }), number({ id: 'n5', instance_type: 'wa_web', waba_id: null }),
  ]
  meta.templates.waba1 = [template('both', 'Hi {{1}}'), template('one', 'Hi {{1}} {{2}}'), template('waiting', 'Hi', { status: 'PENDING' })]
  meta.templates.waba2 = [template('both', 'Hi {{1}}'), template('both', 'Salut {{1}}', { language: 'fr' })]
  meta.templates.waba4 = [template('old', 'Hi')]
  const { body } = await api('delivery')
  assert.deepEqual(body.templates.map((t: Row) => [t.name, t.language, t.variableCount, t.only_on]), [
    ['both', 'en', 1, null], ['both', 'fr', 1, ['202222222222']], ['one', 'en', 2, ['201111111111', '203333333333']],
  ])
  assert.deepEqual([body.needed, body.partial, body.error, body.can_edit], [true, false, null, true])
  assert.deepEqual(body.kinds.map((k: Row) => k.kind), kindsOf('delivery'))
  assert.deepEqual(body.kinds[0], { kind: 'delivery_on_the_way', params: ['customer', 'order', 'courier', 'link'], template_name: null, language: null })
})

test('settings card: saves, replaces and removes only what was sent', async () => {
  tables.wa_message_templates = [
    { user_id: OWNER, kind: 'queue_turn', template_name: 'your_turn', language: 'en', variables: ['1'] },
    { user_id: OTHER, kind: 'delivery_failed', template_name: 'theirs', language: 'en', variables: null },
  ]
  const first = await api('delivery', { kinds: [
    { kind: 'delivery_on_the_way', template_name: 'on_the_way', language: 'ar', variables: ['1', '2'] },
    { kind: 'delivery_failed', template_name: 'failed', language: 'pt_BR' },
  ] })
  assert.equal(first.status, 200)
  assert.deepEqual(first.body.kinds.slice(0, 3).map((k: Row) => [k.template_name, k.language]), [['on_the_way', 'ar'], ['failed', 'pt_BR'], [null, null]])
  await api('delivery', { kinds: [{ kind: 'delivery_on_the_way', template_name: '' }, { kind: 'delivery_failed', template_name: 'failed_2', language: 'en', variables: [] }] })
  assert.deepEqual(saved(), [['delivery_failed', 'failed_2', 'en', []], ['queue_turn', 'your_turn', 'en', ['1']]])
  assert.deepEqual(saved(OTHER), [['delivery_failed', 'theirs', 'en', null]])
})

test('settings card: one wrong entry and nothing is saved', async () => {
  const good = { kind: 'delivery_failed', template_name: 'failed', language: 'en' }
  for (const bad of [
    { ...good, kind: 'queue_turn' }, { ...good, template_name: 'Not Allowed' }, { ...good, language: 'english' }, { ...good, language: undefined },
    { ...good, variables: ['1', '2', '3', '4'] }, { ...good, variables: ['a-b'] }, { ...good, kind: 'delivery_courier_link', variables: ['1', '2'] }, null,
  ]) {
    const r = await api('delivery', { kinds: [good, bad] })
    assert.deepEqual([r.status, r.body.code], [400, 'invalid_template'], JSON.stringify(bad))
  }
  for (const kinds of [[], 'x', Array(51).fill(good)]) assert.equal((await api('delivery', { kinds })).body.code, 'invalid_kinds')
  assert.deepEqual(saved(), [])
})

test('settings card: the rights of the page it is on', async () => {
  const section: Record<Area, PermGroup> = { delivery: 'delivery', appointments: 'appointments', events: 'appointments', queue: 'appointments', support: 'support', helpdesk: 'support', contracts: 'support', kiosk: 'field_team', stores: 'connectors', wix: 'integrations' }
  const plan = tables.plans[0]
  Object.assign(plan, { allow_events: true, allow_helpdesk: true, allow_esign: true })
  try {
    for (const area of AREAS) {
      const kinds = [{ kind: kindsOf(area)[0], template_name: '' }]
      const everythingElse = { delivery: 'edit', appointments: 'edit', support: 'edit', field_team: 'edit', connectors: 'edit', integrations: 'edit', [section[area]]: 'none' } as const
      let as = member({ [section[area]]: 'view' })
      assert.deepEqual([(await api(area, { as })).body.can_edit, (await api(area, { as, kinds })).status], [false, 403], `${area}: view`)
      as = member({ [section[area]]: 'edit' })
      // Delivery settings belong to the owner and team admins.
      assert.deepEqual([(await api(area, { as })).body.can_edit, (await api(area, { as, kinds })).status], area === 'delivery' ? [false, 403] : [true, 200], `${area}: edit`)
      as = member(everythingElse)
      assert.equal((await api(area, { as })).status, 403, `${area}: none`)
      as = member({}, 'admin')
      assert.equal((await api(area, { as, kinds })).status, 200, `${area}: admin`)
    }
  } finally { plan.allow_events = false }
  const r = await api('events')
  assert.deepEqual([r.status, r.body.code], [403, 'plan_feature'])
})

test('settings card: a member limited to some numbers sees the templates of those numbers', async () => {
  tables.whatsapp_instances = [number(), number({ id: 'n2', waba_id: 'waba2' })]
  meta.templates = { waba1: [template('one', 'Hi')], waba2: [template('two', 'Hi')] }
  const as = member({ appointments: 'edit' })
  tables.team_member_instances = [{ member_user_id: MEMBER, instance_id: 'n2' }]
  const { body } = await api('queue', { as })
  assert.deepEqual([body.templates.map((t: Row) => t.name), body.partial, body.error], [['two'], true, null])
})

test('settings card: opens when Meta does not answer or an account id is missing', async () => {
  tables.whatsapp_instances = [number(), number({ id: 'n2', waba_id: 'waba2' })]
  choose({ kind: 'delivery_failed', template_name: 'failed', variables: ['1'] })
  meta.templates = { waba1: [template('one', 'Hi')] }
  meta.broken.add('waba2')
  const refused = await api('delivery')
  assert.deepEqual([refused.status, refused.body.templates.map((t: Row) => [t.name, t.only_on]), refused.body.partial], [200, [['one', null]], true], 'not known whether the other number has it')
  assert.match(refused.body.error, /validating access token/)
  assert.equal(refused.body.kinds[1].template_name, 'failed')
  tables.whatsapp_instances = [number({ waba_id: null })]
  const none = await api('delivery')
  assert.deepEqual([none.status, none.body.needed, none.body.error], [200, true, 'no_waba_id'])
  // Longer than the list: a template that was not read is not called deleted.
  tables.whatsapp_instances = [number()]
  meta.templates = { waba1: many(2500) }
  const long = await api('delivery')
  assert.deepEqual([long.body.templates.length, long.body.partial, long.body.error], [2000, true, 'too_many'])
})

test('settings card: a template edited in Meta is filled with its new variables', async () => {
  choose({ kind: 'delivery_failed', template_name: 'failed', variables: ['1', '2'] })
  meta.templates.waba1 = [template('failed', 'Hi {{1}}, order {{2}}: {{3}}')]
  await api('delivery')
  assert.deepEqual(saved(), [['delivery_failed', 'failed', 'en', ['1', '2', '3']]])
  // It no longer fits: the choice stays and the page shows why.
  meta.templates.waba1 = [template('failed', '{{1}} {{2}} {{3}} {{4}}')]
  await api('delivery')
  assert.deepEqual(saved(), [['delivery_failed', 'failed', 'en', ['1', '2', '3']]])
  // Another template is saved while Meta is still answering: that choice stays.
  Object.defineProperty(meta.templates, 'waba1', { get() {
    choose({ kind: 'delivery_failed', template_name: 'newer', variables: ['1'] })
    return [template('failed', 'Hi {{1}}')]
  } })
  await api('delivery')
  assert.deepEqual(saved(), [['delivery_failed', 'newer', 'en', ['1']]])
})

test('settings card: before the migration the page opens and saving says so', async () => {
  delete tables.wa_message_templates
  const page = await api('delivery')
  assert.deepEqual([page.status, page.body.kinds[0].template_name], [200, null])
  const save = await api('delivery', { kinds: [{ kind: 'delivery_failed', template_name: 'failed', language: 'en' }] })
  assert.deepEqual([save.status, save.body.code], [503, 'not_migrated'])
})
