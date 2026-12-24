#!/usr/bin/env node
// Checks of the pure CRM-connector logic: contact import mapping / dedupe
// (lib/integrations/import.ts), WhatsApp message rendering
// (lib/integrations/messages.ts), helpers (lib/integrations/util.ts) and the
// provider catalogue (lib/integrations/registry.ts). No network, no database.
//
//   node scripts/integrations-check-import.mjs
import assert from 'node:assert/strict'

process.removeAllListeners('warning')
const { default: createJiti } = await import('jiti')
const jiti = createJiti(import.meta.url)
const I = jiti('../lib/integrations/import.ts')
const M = jiti('../lib/integrations/messages.ts')
const U = jiti('../lib/integrations/util.ts')
const R = jiti('../lib/integrations/registry.ts')

let passed = 0
const failures = []
function test(name, fn) { try { fn(); passed++ } catch (e) { failures.push(`${name}: ${e.message}`) } }

// ── guessMapping ─────────────────────────────────────────────────────────
test('guess english headers', () => {
  const m = I.guessMapping(['First Name', 'Last Name', 'Mobile Phone', 'Email Address', 'Company', 'Notes'])
  assert.deepEqual(m, { 'First Name': 'first_name', 'Last Name': 'last_name', 'Mobile Phone': 'phone', 'Email Address': 'email', Company: 'company', Notes: 'ignore' })
})
test('guess arabic headers', () => {
  const m = I.guessMapping(['الاسم', 'رقم الجوال', 'البريد الإلكتروني', 'الوسوم'])
  assert.equal(m['الاسم'], 'name')
  assert.equal(m['رقم الجوال'], 'phone')
  assert.equal(m['البريد الإلكتروني'], 'email')
  assert.equal(m['الوسوم'], 'tags')
})
test('whatsapp column wins over phone', () => {
  const m = I.guessMapping(['Phone', 'WhatsApp number', 'Name'])
  assert.equal(m['WhatsApp number'], 'phone')
  assert.equal(m.Phone, 'ignore')
})
test('turkish / french headers', () => {
  const m = I.guessMapping(['Ad Soyad', 'Telefon', 'E-posta', 'Société'])
  assert.equal(m['Ad Soyad'], 'name'); assert.equal(m.Telefon, 'phone'); assert.equal(m['E-posta'], 'email'); assert.equal(m['Société'], 'company')
})

// ── toCandidates ─────────────────────────────────────────────────────────
const mapping = { Phone: 'phone', First: 'first_name', Last: 'last_name', Mail: 'email', Tags: 'tags', City: 'var:City', Org: 'company' }
test('candidates: normalise phone with default cc, join names, split tags, custom fields', () => {
  const [c] = I.toCandidates([{ Phone: '050 123 4567', First: 'Sara', Last: 'Ali', Mail: 'SARA@EXAMPLE.COM', Tags: 'vip; riyadh,vip', City: 'Riyadh', Org: 'ACME' }], mapping, { defaultCc: '966', extraTags: ['imported'] })
  assert.equal(c.phone, '966501234567')
  assert.equal(c.name, 'Sara Ali')
  assert.equal(c.email, 'sara@example.com')
  assert.deepEqual(c.tags.sort(), ['imported', 'riyadh', 'vip'])
  assert.deepEqual(c.vars, { City: 'Riyadh', company: 'ACME' })
  assert.equal(c.error, undefined)
})
test('candidates: international numbers kept, 00 prefix dropped', () => {
  const cs = I.toCandidates([{ Phone: '+20 100 000 0000' }, { Phone: '00971501112222' }], { Phone: 'phone' }, { defaultCc: '966' })
  assert.equal(cs[0].phone, '201000000000')
  assert.equal(cs[1].phone, '971501112222')
})
test('candidates: errors', () => {
  const cs = I.toCandidates([{ Phone: '' }, { Phone: '12' }, { Phone: '+966501234567', Mail: 'not-an-email' }], mapping)
  assert.deepEqual(cs.map(c => c.error), ['missing_phone', 'invalid_phone', undefined])
  assert.deepEqual([cs[2].phone, cs[2].email, cs[2].badEmail], ['966501234567', '', true]) // saved, without the address
})
test('candidates: capped at MAX_IMPORT_ROWS', () => {
  const rows = Array.from({ length: I.MAX_IMPORT_ROWS + 5 }, (_, i) => ({ Phone: `+9665${String(10000000 + i)}` }))
  assert.equal(I.toCandidates(rows, { Phone: 'phone' }).length, I.MAX_IMPORT_ROWS)
})
test('customKey sanitises and blocks prototype keys', () => {
  assert.equal(I.customKey('var_Loyalty Tier'), 'Loyalty_Tier')
  assert.equal(I.customKey('__proto__'), '')
})

// ── classify / summarize ─────────────────────────────────────────────────
const existing = [
  { id: 'c1', phone: '966501234567', name: 'Sara', email: null, tags: ['old'], variables: { City: 'Jeddah' } },
  { id: 'c2', phone: '966509999999', name: 'Omar', email: 'omar@example.com', tags: [], variables: {} },
]
test('classify: new / update / email_match / duplicate_in_file / invalid', () => {
  const cs = I.toCandidates([
    { Phone: '+966501234567', First: 'Sara' },             // update (phone match)
    { Phone: '+966501111111', Mail: 'omar@example.com' },   // email_match
    { Phone: '+966502222222', First: 'New' },               // new
    { Phone: '+966502222222', First: 'Dup' },               // duplicate_in_file
    { Phone: 'abc' },                                       // invalid
    { Phone: '+966503333333', First: 'Mona' },              // hidden (a customer the person may not see)
    { Phone: '+966504444444', Mail: 'mona@example.com' },   // hidden (their email)
  ], mapping)
  const list = I.classify(cs, [...existing, { id: 'c3', phone: '966503333333', name: 'Mona', email: 'mona@example.com', tags: [], variables: {}, hidden: true }])
  assert.deepEqual(list.map(c => c.verdict), ['update', 'email_match', 'new', 'duplicate_in_file', 'invalid', 'hidden', 'hidden'])
  assert.equal(list[5].existingName || list[6].existingName, undefined)
  assert.equal(list[0].existingId, 'c1')
  assert.deepEqual(I.summarize(list), { new: 1, update: 1, email_match: 1, duplicate_in_file: 1, invalid: 1, hidden: 2 })
})

// ── mergePatch ───────────────────────────────────────────────────────────
const incoming = { row: 1, phone: '966501234567', name: 'Sara Ali', email: 'sara@example.com', tags: ['vip'], vars: { City: 'Riyadh', Tier: 'Gold' } }
test('merge fills blanks only', () => {
  const p = I.mergePatch(existing[0], incoming, 'merge')
  assert.equal(p.name, undefined)            // existing name kept
  assert.equal(p.email, 'sara@example.com')  // blank filled
  assert.deepEqual(p.tags, ['old', 'vip'])
  assert.deepEqual(p.variables, { City: 'Jeddah', Tier: 'Gold' })
})
test('update overwrites', () => {
  const p = I.mergePatch(existing[0], incoming, 'update')
  assert.equal(p.name, 'Sara Ali')
  assert.deepEqual(p.variables, { City: 'Riyadh', Tier: 'Gold' })
})
test('skip and no-op', () => {
  assert.equal(I.mergePatch(existing[0], incoming, 'skip'), null)
  assert.equal(I.mergePatch(existing[1], { row: 1, phone: '966509999999', name: '', email: '', tags: [], vars: {} }, 'merge'), null)
})

// ── messages ─────────────────────────────────────────────────────────────
test('every message has all four languages and its placeholders', () => {
  for (const d of M.NOTIFY_DEFS) for (const l of M.MSG_LANGS) {
    assert.ok(d.defaults[l], `${d.key}/${l}`)
    for (const p of d.placeholders) if (!['order_url', 'tracking_number', 'tracking_url', 'carrier', 'store_name', 'total', 'status', ...(d.key === 'shipment_update' ? ['order_number'] : [])].includes(p)) assert.ok(d.defaults[l].includes(`{{${p}}}`), `${d.key}/${l} uses {{${p}}}`)
  }
})
test('render drops lines whose link is empty', () => {
  const text = M.buildMessage('order_created', 'en', { customer_name: 'Sara', order_number: '#1042', total: 'SAR 250.00', store_name: 'Shop', order_url: '' })
  assert.ok(!text.includes('{{'))
  assert.ok(!/\n$/.test(text))
  assert.ok(text.includes('#1042'))
  assert.equal(text.split('\n').length, 4)
})
test('shipped message names the carrier per language', () => {
  assert.ok(M.buildMessage('order_shipped', 'en', { order_number: '#1', carrier: 'Aramex', tracking_number: '1', tracking_url: 'u' }).includes('with Aramex'))
  assert.ok(M.buildMessage('order_shipped', 'ar', { order_number: '#1', carrier: 'Aramex', tracking_number: '1', tracking_url: 'u' }).includes('مع Aramex'))
  assert.ok(!M.buildMessage('order_shipped', 'en', { order_number: '#1', tracking_number: '1', tracking_url: 'u' }).includes(' with '))
})
test('custom text wins; default customer name per language', () => {
  assert.equal(M.buildMessage('order_delivered', 'ar', {}, { order_delivered: 'Hi {{customer_name}}' }), 'Hi عميلنا العزيز')
})
test('notify defaults and switches', () => {
  assert.equal(M.isNotifyOn({}, 'order_created'), true)
  assert.equal(M.isNotifyOn({ notify: { order_created: false } }, 'order_created'), false)
})
test('pickLang', () => {
  assert.equal(M.pickLang('ar-SA'), 'ar'); assert.equal(M.pickLang('de', 'en'), 'en'); assert.equal(M.pickLang(null), 'ar')
})

// ── util ─────────────────────────────────────────────────────────────────
test('normalizePhone', () => {
  assert.equal(U.normalizePhone('+966 50 123 4567'), '966501234567')
  assert.equal(U.normalizePhone('0501234567', '966'), '966501234567')
  assert.equal(U.normalizePhone('123'), '')
  assert.equal(U.joinPhone('+966', '0501234567'), '966501234567')
})
test('stage mapping from text', () => {
  assert.equal(U.stageFromText('Cancelled'), 'cancelled')
  assert.equal(U.stageFromText('تم الشحن'), 'shipped')
  assert.equal(U.stageFromText('Kargoya verildi'), 'shipped')
  assert.equal(U.shipmentStageFromText('Out for Delivery'), 'out_for_delivery')
  assert.equal(U.shipmentStageFromText('Teslim edildi'), 'delivered')
})
test('xml helpers', () => {
  assert.equal(U.xmlTag('<s:Body><ns1:code>7</ns1:code></s:Body>', 'code'), '7')
  assert.deepEqual(U.xmlBlocks('<a><b>1</b><b>2</b></a>', 'b'), ['1', '2'])
  assert.equal(U.xmlEscape('<a&"b">'), '&lt;a&amp;&quot;b&quot;&gt;')
})

// ── registry ─────────────────────────────────────────────────────────────
test('catalogue: 17 providers, unique ids, every category gated', () => {
  assert.equal(R.PROVIDERS.length, 17)
  assert.equal(new Set(R.PROVIDER_IDS).size, 17)
  for (const p of R.PROVIDERS) {
    assert.ok(R.CATEGORY_FEATURE[p.category], p.id)
    if (p.auth === 'oauth') assert.equal(p.oauthEnv?.length, 2, p.id)
  }
  assert.deepEqual(R.missingFields(R.getProvider('shopify'), { shop_domain: 'x' }), ['access_token', 'api_secret'])
  assert.deepEqual(R.secretFieldKeys(R.getProvider('odoo')), ['api_key'])
})

if (failures.length) {
  console.error(failures.map(f => `✗ ${f}`).join('\n'))
  console.error(`${failures.length} failed, ${passed} passed`)
  process.exit(1)
}
console.log(`ok ${passed} tests`)
