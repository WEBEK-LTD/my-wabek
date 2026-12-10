#!/usr/bin/env node
// Unit tests of the CRM business rules (lib/crm/core.ts).
//
//   node scripts/crm-check.mjs
//
// Needs Node >= 22.18 (TypeScript type stripping) — or falls back to jiti.
// Exits with code 1 on the first failing assertion.
import assert from 'node:assert/strict'

process.removeAllListeners('warning')

let C, PL
try {
  C = await import('../lib/crm/core.ts')
  PL = await import('../lib/crm/contacts-plan.ts')
} catch {
  const { default: createJiti } = await import('jiti')
  const jiti = createJiti(import.meta.url)
  C = jiti('../lib/crm/core.ts')
  PL = jiti('../lib/crm/contacts-plan.ts')
}

let passed = 0
const test = (name, fn) => {
  try { fn(); passed++ } catch (e) { console.error(`✗ ${name}\n`, e); process.exit(1) }
}

/* ── Custom fields ── */
test('field definition: valid select', () => {
  const r = C.sanitizeFieldDefinition({ key: 'tier', label: ' Tier ', type: 'select', options: ['Gold', 'Gold', ' Silver ', ''] })
  assert.equal(r.ok, true)
  assert.deepEqual(r.def.options, ['Gold', 'Silver'])
  assert.equal(r.def.label, 'Tier')
})
test('field definition: errors', () => {
  assert.equal(C.sanitizeFieldDefinition({ key: 'bad key', label: 'x', type: 'text' }).error, 'invalid_key')
  assert.equal(C.sanitizeFieldDefinition({ key: 'email', label: 'x', type: 'text' }).error, 'reserved_key')
  assert.equal(C.sanitizeFieldDefinition({ key: 'a', label: '', type: 'text' }).error, 'invalid_label')
  assert.equal(C.sanitizeFieldDefinition({ key: 'a', label: 'A', type: 'blob' }).error, 'invalid_type')
  assert.equal(C.sanitizeFieldDefinition({ key: 'a', label: 'A', type: 'select', options: [] }).error, 'invalid_options')
  assert.equal(C.sanitizeFieldDefinition({ key: 'a', label: 'A', type: 'currency', currency: 'dollars' }).error, 'invalid_currency')
  assert.equal(C.sanitizeFieldDefinition({ key: 'a', label: 'A', type: 'currency', currency: 'sar' }).def.currency, 'SAR')
})
test('field values', () => {
  const v = (type, raw, options = []) => C.normalizeFieldValue({ type, options }, raw)
  assert.deepEqual(v('number', '1,250.50'), { ok: true, value: '1250.5' })
  assert.deepEqual(v('currency', '99'), { ok: true, value: '99.00' })
  assert.equal(v('number', '12abc').ok, false)
  assert.deepEqual(v('date', '2026-02-28'), { ok: true, value: '2026-02-28' })
  assert.equal(v('date', '2026-02-30').ok, false)
  assert.deepEqual(v('select', 'Gold', ['Gold']), { ok: true, value: 'Gold' })
  assert.equal(v('select', 'Bronze', ['Gold']).error, 'not_an_option')
  assert.equal(v('file', 'http://x.com/a.pdf').ok, false)
  assert.equal(v('file', 'https://x.com/a.pdf').ok, true)
  assert.deepEqual(v('text', '   '), { ok: true, value: null })
  assert.deepEqual(v('text', null), { ok: true, value: null })
})

/* ── Lead score ── */
const now = new Date('2026-12-10T12:00:00Z')
const base = { inbound30d: 0, lastInboundAt: null, campaignReads30d: 0, linkClicks30d: 0, storeOrders90d: 0, hasEmail: false, lifecycle: 'lead', optedOut: false, blocked: false }
test('score: empty contact is 0', () => {
  assert.deepEqual(C.computeLeadScore(base, C.DEFAULT_SCORE_RULES, now), { score: 0, breakdown: [] })
})
test('score: caps and breakdown', () => {
  const r = C.computeLeadScore({ ...base, inbound30d: 50, lastInboundAt: '2026-12-09T10:00:00Z', hasEmail: true }, C.DEFAULT_SCORE_RULES, now)
  assert.equal(r.score, 30 + 15 + 5)
  assert.deepEqual(r.breakdown.map(l => l.rule), ['inbound_message', 'recent_reply', 'has_email'])
})
test('score: clamps to 0..100, opt-out negative, blocked zero', () => {
  const max = C.computeLeadScore({ ...base, inbound30d: 99, lastInboundAt: now.toISOString(), campaignReads30d: 99, linkClicks30d: 99, storeOrders90d: 99, hasEmail: true, lifecycle: 'vip' }, C.DEFAULT_SCORE_RULES, now)
  assert.equal(max.score, 100)
  const out = C.computeLeadScore({ ...base, hasEmail: true, optedOut: true }, C.DEFAULT_SCORE_RULES, now)
  assert.equal(out.score, 0)
  assert.equal(out.breakdown.find(l => l.rule === 'opted_out').points, -40)
  assert.equal(C.computeLeadScore({ ...base, inbound30d: 5, blocked: true }, C.DEFAULT_SCORE_RULES, now).score, 0)
})
test('score: disabled rule and sanitised rules', () => {
  const rules = C.sanitizeScoreRules({ inbound_message: { points: 500, cap: -3, enabled: false }, has_email: { points: '7' } })
  assert.equal(rules.inbound_message.points, 100)
  assert.equal(rules.inbound_message.cap, 0)
  assert.equal(rules.has_email.points, 7)
  assert.equal(rules.link_click.points, C.DEFAULT_SCORE_RULES.link_click.points)
  assert.equal(C.computeLeadScore({ ...base, inbound30d: 3, hasEmail: true }, rules, now).score, 7)
})
test('score band', () => {
  assert.equal(C.scoreBand(10), 'cold'); assert.equal(C.scoreBand(30), 'warm'); assert.equal(C.scoreBand(60), 'hot')
})

/* ── Duplicates ── */
test('duplicate keys', () => {
  assert.equal(C.phoneMatchKey('966501234567'), C.phoneMatchKey('0501234567'))
  assert.equal(C.phoneMatchKey('123'), null)
  assert.equal(C.emailMatchKey(' Sara@Example.com '), 'sara@example.com')
  assert.equal(C.nameMatchKey('أحمد  علي'), C.nameMatchKey('احمد علي'))
  assert.equal(C.nameMatchKey('Ali'), null)
})
test('duplicate groups + dismissals', () => {
  const rows = [
    { id: 'a', phone: '966501234567', email: null, name: 'Sara Ali' },
    { id: 'b', phone: '0501234567', email: 'x@y.com', name: null },
    { id: 'c', phone: '447700900000', email: 'X@y.com', name: null },
    { id: 'd', phone: '201000000000', email: null, name: 'Omar' },
  ]
  const g = C.findDuplicateGroups(rows)
  assert.equal(g.length, 1)
  assert.deepEqual(g[0].ids.sort(), ['a', 'b', 'c'])
  assert.deepEqual(g[0].reasons, ['phone', 'email'])
  const g2 = C.findDuplicateGroups(rows, new Set([C.pairKey('a', 'b')]))
  assert.deepEqual(g2.map(x => x.ids.sort()), [['b', 'c']])
})
test('merge plan', () => {
  const p = { id: 'p', name: null, email: 'p@x.com', tags: ['a'], variables: { city: 'Riyadh', tier: '' }, opted_out: false, is_blocked: false, lifecycle_stage: 'lead', lead_score: 10, source: null, created_at: '2026-02-01' }
  const o = { id: 'o', name: 'Sara', email: 'o@x.com', tags: ['a', 'b'], variables: { tier: 'Gold', city: 'Jeddah' }, opted_out: true, is_blocked: false, lifecycle_stage: 'customer', lead_score: 40, source: 'store', source_detail: { store: 'wix' }, created_at: '2026-01-01' }
  const m = C.mergePlan(p, o)
  assert.equal(m.name, 'Sara')
  assert.equal(m.email, 'p@x.com')
  assert.deepEqual(m.tags, ['a', 'b'])
  assert.deepEqual(m.variables, { tier: 'Gold', city: 'Riyadh' })
  assert.equal(m.opted_out, true)
  assert.equal(m.lifecycle_stage, 'customer')
  assert.equal(m.lead_score, 40)
  assert.equal(m.source, 'store')
  assert.deepEqual(m.source_detail, { store: 'wix' })
})

/* ── Tasks ── */
test('task buckets', () => {
  const n = new Date(2026, 11, 10, 12, 0)
  assert.equal(C.taskBucket(null, n), 'no_date')
  assert.equal(C.taskBucket(new Date(2026, 11, 10, 11, 0).toISOString(), n), 'overdue')
  assert.equal(C.taskBucket(new Date(2026, 11, 10, 23, 59).toISOString(), n), 'today')
  assert.equal(C.taskBucket(new Date(2026, 11, 11, 0, 0).toISOString(), n), 'upcoming')
})
test('remind presets', () => {
  const n = new Date(2026, 11, 10, 22, 30)
  assert.equal(C.remindPresetTime('in_1h', n).getTime(), n.getTime() + 3600_000)
  const t = C.remindPresetTime('tomorrow', n)
  assert.deepEqual([t.getDate(), t.getHours(), t.getMinutes()], [11, 9, 0])
  const d3 = C.remindPresetTime('in_3_days', new Date(2026, 11, 30, 8, 0))
  assert.deepEqual([d3.getFullYear(), d3.getMonth(), d3.getDate(), d3.getHours()], [2027, 0, 2, 9])
})
test('task order', () => {
  const list = [
    { id: 1, due_at: null, priority: 'urgent' },
    { id: 2, due_at: '2026-12-11T10:00:00Z', priority: 'low' },
    { id: 3, due_at: '2026-12-11T10:00:00Z', priority: 'high' },
    { id: 4, due_at: '2026-12-10T10:00:00Z', priority: 'normal' },
  ]
  assert.deepEqual(list.sort(C.compareTasks).map(t => t.id), [4, 3, 2, 1])
})

/* ── Mentions ── */
test('mentions', () => {
  const id = '1b4e28ba-2fa1-11d2-883f-0016d3cca427'
  const body = `Call back @[Omar H](${id}) please @[Omar H](${id.toUpperCase()}) and @[x](not-a-uuid)`
  assert.deepEqual(C.parseMentions(body), [id])
  const parts = C.splitMentions(body)
  assert.equal(parts[1].kind, 'mention')
  assert.equal(parts[1].name, 'Omar H')
  assert.equal(C.noteText(`Hi @[Sara](${id})!`), 'Hi @Sara!')
})

/* ── Filters ── */
test('filter parse / params round trip', () => {
  const f = C.parseCrmFilter({ search: ' sara ', tags: 'vip,vip,new', status: 'active', lifecycle: 'lead,bogus,vip', source: ['store'], owner: 'none', score_min: '120', field_key: 'tier', field_op: 'eq', field_value: 'Gold' })
  assert.equal(f.search, 'sara')
  assert.deepEqual(f.tags, ['vip', 'new'])
  assert.deepEqual(f.lifecycle, ['lead', 'vip'])
  assert.deepEqual(f.source, ['store'])
  assert.equal(f.owner, 'none')
  assert.equal(f.scoreMin, 100)
  assert.deepEqual(f.field, { key: 'tier', op: 'eq', value: 'Gold' })
  assert.deepEqual(C.parseCrmFilter(C.crmFilterParams(f)), f)
  assert.equal(C.countActiveFilters(f), 8)
  assert.equal(C.parseCrmFilter({ owner: 'robert' }).owner, null)
  assert.deepEqual(C.parseCrmFilter(null), C.EMPTY_FILTER)
})

/* ── Plan gating ── */
test('plan features: tier defaults before migration 110', () => {
  assert.equal(PL.crmPlanFeatures({ name: 'Free' }).allow_crm_customers, false)
  const st = PL.crmPlanFeatures({ name: 'Starter' })
  assert.deepEqual([st.allow_crm_customers, st.allow_crm_dedupe, st.allow_lead_scoring, st.max_crm_custom_fields], [true, false, false, 10])
  assert.equal(PL.crmPlanFeatures({ name: 'pro' }).allow_lead_scoring, true)
  assert.equal(PL.crmPlanFeatures({ name: 'Business' }).max_crm_saved_views, -1)
  assert.equal(PL.crmPlanFeatures(null).allow_crm_customers, true)
})
test('plan features: columns win; never more than the CRM itself', () => {
  const f = PL.crmPlanFeatures({ name: 'Starter', allow_crm_customers: false, allow_crm_dedupe: true, max_crm_custom_fields: 99 })
  assert.deepEqual([f.allow_crm_customers, f.allow_crm_dedupe, f.max_crm_custom_fields], [false, false, 0])
  const g = PL.crmPlanFeatures({ name: 'Custom', allow_crm_customers: true, allow_lead_scoring: false, max_crm_saved_views: '7' })
  assert.deepEqual([g.allow_lead_scoring, g.max_crm_saved_views, g.max_crm_custom_fields], [false, 7, -1])
  assert.equal(PL.crmPlanFeatures({ name: 'Pro', allow_crm: false }).allow_crm_customers, false) // whole CRM off (migration 100)
  assert.equal(PL.crmPlanFeatures({ name: 'Pro', allow_crm: false }).allow_lead_scoring, false)
  assert.equal(PL.underLimit(4, 5), true); assert.equal(PL.underLimit(5, 5), false); assert.equal(PL.underLimit(500, -1), true)
})

console.log(`✓ ${passed} CRM checks passed`)
