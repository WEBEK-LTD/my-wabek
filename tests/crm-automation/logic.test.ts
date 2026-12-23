// CRM automation — pure rules (lib/crm-automation/logic.ts, plan-fields.ts).
//   node scripts/run-ts-tests.mjs tests/crm-automation
import { idleStart } from '../../lib/crm-automation/rules-api'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  sanitizeRule, sanitizeAction, sanitizeCondition, eventMatchesRule, triggersForEvent, conditionsHold, fillTemplate, messageVars,
  pickRoundRobin, pickByLoad, eligibleMembers, withinHours, wallClock, effectiveStatus, routingRuleMatches, sanitizeRoutingRule,
  detectLanguage, noReplyDueTimes, isHumanReply, isOurMessage, sanitizeStep, sanitizeSequence, stepDueAt, nextOpenTime, stopReason,
  dmKey, sanitizeRefs, extractMentions, mergeMessages, readableMentions, storedMentions, splitDelay, neverOpen, type DealFacts, type ContactFacts, type BusinessHours,
} from '../../lib/crm-automation/logic'
import { automationPlanFrom, withinLimit, AUTO_PLAN_FIELDS } from '../../lib/crm-automation/plan-fields'
import { DASHBOARD_SECTIONS, findActive, isItemLocked } from '../../components/layout/nav'

const U1 = '11111111-1111-4111-8111-111111111111'
const U2 = '22222222-2222-4222-8222-222222222222'
const U3 = '33333333-3333-4333-8333-333333333333'
const ST = '44444444-4444-4444-8444-444444444444'
const PL = '55555555-5555-4555-8555-555555555555'

const week = (open: number[], start = '09:00', end = '17:00', timezone = 'UTC'): BusinessHours =>
  ({ timezone, days: [0, 1, 2, 3, 4, 5, 6].map(d => ({ open: open.includes(d), start, end })) })

/* ── Plan ─────────────────────────────────────────────────── */

test('plan: missing columns → everything off, limits 0', () => {
  const p = automationPlanFrom({ name: 'Pro' })
  assert.equal(p.allow_deal_automation, false)
  assert.equal(p.allow_team_chat, false)
  assert.equal(p.max_automation_rules, 0)
  assert.equal(automationPlanFrom(null).allow_sequences, false)
})
test('plan: explicit values, -1 unlimited, garbage → 0', () => {
  const p = automationPlanFrom({ allow_sequences: true, max_sequences: -1, max_automation_rules: '12', allow_shifts: 'true' })
  assert.equal(p.allow_sequences, true)
  assert.equal(p.allow_shifts, false) // only boolean true counts
  assert.equal(p.max_sequences, -1)
  assert.equal(p.max_automation_rules, 12)
  assert.equal(automationPlanFrom({ max_sequences: -7 }).max_sequences, -1)
  assert.equal(automationPlanFrom({ max_sequences: 'x' }).max_sequences, 0)
  assert.equal(AUTO_PLAN_FIELDS.length, 9)
})
test('plan: limits', () => {
  assert.equal(withinLimit(-1, 10_000), true)
  assert.equal(withinLimit(10, 9), true)
  assert.equal(withinLimit(10, 10), false)
  assert.equal(withinLimit(0, 0), false)
})

/* ── Rules: validation ────────────────────────────────────── */

test('rule: valid deal rule is cleaned', () => {
  const r = sanitizeRule({
    name: '  Won  ', trigger: 'deal_stage_entered', trigger_config: { pipeline_id: PL, stage_id: ST, days: 9, junk: 1 },
    conditions: [{ field: 'deal.value', op: 'gte', value: ' 1000 ' }],
    actions: [{ type: 'send_whatsapp', text: 'Hi {name}', template_name: 'Thank-You!' }, { type: 'add_tag', tag: 'customer' }],
  })
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.equal(r.rule.name, 'Won')
  assert.equal(r.rule.is_active, true)
  assert.deepEqual(r.rule.trigger_config, { pipeline_id: PL, stage_id: ST })
  assert.equal(r.rule.conditions![0].value, '1000')
  assert.equal(r.rule.actions![0].template_name, 'thankyou')
})
test('rule: errors are reported per field', () => {
  const r = sanitizeRule({ name: '', trigger: 'nope', actions: [{ type: 'create_task' }, { type: 'webhook', url: 'http://insecure.example' }] })
  assert.equal(r.ok, false)
  if (r.ok) return
  const fields = r.errors.map(e => `${e.field}:${e.code}`)
  assert.ok(fields.includes('name:required'))
  assert.ok(fields.includes('trigger:invalid'))
  assert.ok(fields.includes('actions.0:title_required'))
  assert.ok(fields.includes('actions.1:url_invalid'))
})
test('rule: at least one action, at most 10', () => {
  const none = sanitizeRule({ name: 'x', trigger: 'deal_won', actions: [] })
  assert.equal(none.ok, false)
  const many = sanitizeRule({ name: 'x', trigger: 'deal_won', actions: Array.from({ length: 11 }, () => ({ type: 'add_tag', tag: 'a' })) })
  assert.equal(many.ok, false)
})
test('rule: partial update keeps other fields out', () => {
  const r = sanitizeRule({ is_active: false }, true)
  assert.equal(r.ok, true)
  if (r.ok) assert.deepEqual(r.rule, { is_active: false })
})
test('rule: trigger config per trigger (days clamped, scope, lifecycle, tag)', () => {
  const idle = sanitizeRule({ name: 'x', trigger: 'deal_idle', trigger_config: { days: 9999 }, actions: [{ type: 'add_tag', tag: 'a' }] })
  assert.equal(idle.ok && idle.rule.trigger_config!.days, 365)
  const nr = sanitizeRule({ name: 'x', trigger: 'customer_no_reply', trigger_config: { scope: 'message' }, actions: [{ type: 'add_tag', tag: 'a' }] })
  assert.deepEqual(nr.ok && nr.rule.trigger_config, { days: 3, scope: 'message' })
  const lc = sanitizeRule({ name: 'x', trigger: 'lifecycle_changed', trigger_config: { lifecycle: 'vip', stage_id: ST }, actions: [{ type: 'add_tag', tag: 'a' }] })
  assert.deepEqual(lc.ok && lc.rule.trigger_config, { lifecycle: 'vip' }) // stage only for deal triggers
})
test('actions: each type validates its fields', () => {
  assert.equal(sanitizeAction({ type: 'send_whatsapp' }).ok, false)
  assert.equal(sanitizeAction({ type: 'send_whatsapp', template_name: 'promo_1' }).ok, true)
  assert.equal(sanitizeAction({ type: 'change_owner', mode: 'nobody' }).ok, false)
  assert.equal(sanitizeAction({ type: 'change_owner', mode: 'load' }).ok, true)
  assert.equal(sanitizeAction({ type: 'change_owner', mode: U1 }).ok, true)
  assert.equal(sanitizeAction({ type: 'move_stage', stage_id: 'x' }).ok, false)
  assert.equal(sanitizeAction({ type: 'set_lifecycle', lifecycle: 'boss' }).ok, false)
  assert.equal(sanitizeAction({ type: 'enroll_sequence', sequence_id: ST }).ok, true)
  const n = sanitizeAction({ type: 'notify', message: 'x', channels: ['sms', 'email', 'email'], assignee: 'who' })
  assert.equal(n.ok, true)
  if (n.ok) { assert.deepEqual(n.action.channels, ['email']); assert.equal(n.action.assignee, 'deal_owner') }
  const t = sanitizeAction({ type: 'create_task', title: 'Call', due_in_hours: -5, priority: 'mega', assignee: U2 })
  assert.equal(t.ok, true)
  if (t.ok) { assert.equal(t.action.due_in_hours, 0); assert.equal(t.action.priority, 'normal'); assert.equal(t.action.assignee, U2) }
})
test('conditions: field / op / custom field key', () => {
  assert.equal(sanitizeCondition({ field: 'deal.value', op: 'gt', value: '5' })?.value, '5')
  assert.equal(sanitizeCondition({ field: 'deal.value', op: 'between' }), null)
  assert.equal(sanitizeCondition({ field: 'contact.field', op: 'eq', value: 'x' }), null) // key required
  assert.equal(sanitizeCondition({ field: 'contact.field', op: 'eq', key: 'city', value: 'Riyadh' })?.key, 'city')
  assert.equal(sanitizeCondition({ field: 'contact.tags', op: 'is_set', value: 'ignored' })?.value, undefined)
  assert.equal(sanitizeCondition({ field: 'contact.tags', op: 'not_contains', value: ' ' }), null) // would hold for everybody
  assert.equal(sanitizeCondition({ field: 'deal.value', op: 'gte', value: 'a lot' }), null)
})
test('conditions and actions about a deal need a trigger with a deal', () => {
  const deal = { field: 'deal.value', op: 'gt', value: '5' }, move = { type: 'move_stage', stage_id: ST }, tag = { type: 'add_tag', tag: 'a' }
  const errors = (r: ReturnType<typeof sanitizeRule>) => (r.ok ? [] : r.errors.map(e => `${e.field} ${e.code}`))
  assert.deepEqual(errors(sanitizeRule({ name: 'x', trigger: 'tag_added', conditions: [deal], actions: [tag, move] })), ['conditions.0 not_for_trigger', 'actions.1 not_for_trigger'])
  assert.deepEqual(errors(sanitizeRule({ name: 'x', trigger: 'deal_won', conditions: [deal], actions: [tag, move] })), [])
  const saved = { trigger: 'deal_won', conditions: [deal], actions: [tag, move] } as never
  assert.deepEqual(errors(sanitizeRule({ trigger: 'task_overdue' }, true, saved)), ['conditions.0 not_for_trigger', 'actions.1 not_for_trigger'])
  assert.deepEqual(errors(sanitizeRule({ trigger: 'task_overdue', conditions: [], actions: [tag] }, true, saved)), [])
  assert.deepEqual(errors(sanitizeRule({ is_active: false }, true, { ...(saved as object), trigger: 'tag_added' } as never)), []) // an old rule can still be paused
})
test('a rule for stuck deals starts with those that get stuck from now on, unless asked', () => {
  const now = new Date('2026-12-20T10:00:00Z'), all = '1970-01-01T00:00:00.000Z', before = '2026-11-01T00:00:00.000Z'
  const rule = (cfg: object, is_active = true) => ({ trigger: 'deal_idle' as const, trigger_config: cfg, is_active })
  assert.equal(idleStart(rule({ days: 7 }), undefined, null, now)?.from, now.toISOString())
  assert.equal(idleStart(rule({ days: 7 }), true, null, now)?.from, all)
  assert.equal(idleStart({ trigger: 'deal_won', trigger_config: {} }, true, null, now)?.from, undefined)
  // Saved again: nothing changes, also for rules from before this setting.
  assert.equal(idleStart(rule({ days: 7 }), false, rule({ days: 7, from: before }), now)?.from, before)
  assert.equal(idleStart(rule({ days: 7 }), false, rule({ days: 7 }), now)?.from, undefined)
  assert.equal(idleStart(rule({ days: 7 }), false, rule({ days: 7, from: all }), now)?.from, now.toISOString())
  // Another period, or started again after a pause.
  assert.equal(idleStart(rule({ days: 3 }), false, rule({ days: 7, from: before }), now)?.from, now.toISOString())
  assert.equal(idleStart({ is_active: true }, undefined, rule({ days: 7, from: before }, false), now)?.from, now.toISOString())
  assert.equal(idleStart({ is_active: true }, undefined, rule({ days: 7, from: all }, false), now)?.from, all)
  assert.equal(idleStart({ name: 'New name' }, undefined, rule({ days: 7, from: before }), now)?.from, before)
})

/* ── Rules: matching + conditions ─────────────────────────── */

test('events: stage changed fires exited then entered', () => {
  assert.deepEqual(triggersForEvent('deal_stage_changed'), ['deal_stage_exited', 'deal_stage_entered'])
  const ev = { kind: 'deal_stage_changed' as const, data: { from_stage_id: 'a', to_stage_id: ST, from_pipeline_id: PL, to_pipeline_id: PL } }
  assert.equal(eventMatchesRule({ trigger: 'deal_stage_entered', trigger_config: { stage_id: ST } }, ev), true)
  assert.equal(eventMatchesRule({ trigger: 'deal_stage_entered', trigger_config: { stage_id: 'b' } }, ev), false)
  assert.equal(eventMatchesRule({ trigger: 'deal_stage_exited', trigger_config: { stage_id: 'a' } }, ev), true)
  assert.equal(eventMatchesRule({ trigger: 'deal_stage_entered', trigger_config: { pipeline_id: 'other' } }, ev), false)
  assert.equal(eventMatchesRule({ trigger: 'deal_stage_entered', trigger_config: {} }, ev), true)
})
test('events: won / lost use the deal pipeline; tags; lifecycle', () => {
  assert.equal(eventMatchesRule({ trigger: 'deal_won', trigger_config: { pipeline_id: PL } }, { kind: 'deal_won', data: {} }, { pipeline_id: PL }), true)
  assert.equal(eventMatchesRule({ trigger: 'deal_won', trigger_config: { pipeline_id: PL } }, { kind: 'deal_won', data: {} }, { pipeline_id: 'x' }), false)
  assert.equal(eventMatchesRule({ trigger: 'deal_lost' }, { kind: 'deal_won', data: {} }), false)
  assert.equal(eventMatchesRule({ trigger: 'tag_added', trigger_config: { tag: 'VIP' } }, { kind: 'tag_added', data: { tags: ['vip', 'x'] } }), true)
  assert.equal(eventMatchesRule({ trigger: 'tag_added', trigger_config: { tag: 'gold' } }, { kind: 'tag_added', data: { tags: ['vip'] } }), false)
  assert.equal(eventMatchesRule({ trigger: 'tag_added', trigger_config: {} }, { kind: 'tag_added', data: { tags: ['any'] } }), true)
  assert.equal(eventMatchesRule({ trigger: 'lifecycle_changed', trigger_config: { lifecycle: 'customer' } }, { kind: 'lifecycle_changed', data: { from: 'lead', to: 'customer' } }), true)
  assert.equal(eventMatchesRule({ trigger: 'lifecycle_changed', trigger_config: { lifecycle: 'vip' } }, { kind: 'lifecycle_changed', data: { to: 'customer' } }), false)
})

const deal: DealFacts = { id: 'd', pipeline_id: PL, stage_id: ST, value: 2500, source: 'website', owner_member_id: U1, status: 'open' }
const contact: ContactFacts = { id: 'c', phone: '966500000001', name: 'Sara Ali', source: 'ad', lifecycle_stage: 'qualified', tags: ['Hot', 'riyadh'], lead_score: 42, variables: { city: 'Riyadh', plan: '' } }

test('conditions: numbers, text, tags, custom fields, set / empty (AND)', () => {
  assert.equal(conditionsHold([{ field: 'deal.value', op: 'gte', value: '2500' }], deal, contact), true)
  assert.equal(conditionsHold([{ field: 'deal.value', op: 'gt', value: '2500' }], deal, contact), false)
  assert.equal(conditionsHold([{ field: 'deal.value', op: 'lt', value: 'abc' }], deal, contact), false)
  assert.equal(conditionsHold([{ field: 'deal.source', op: 'eq', value: 'WEBSITE' }], deal, contact), true)
  assert.equal(conditionsHold([{ field: 'contact.tags', op: 'contains', value: 'hot' }], deal, contact), true)
  assert.equal(conditionsHold([{ field: 'contact.tags', op: 'not_contains', value: 'hot' }], deal, contact), false)
  assert.equal(conditionsHold([{ field: 'contact.field', key: 'city', op: 'eq', value: 'riyadh' }], deal, contact), true)
  assert.equal(conditionsHold([{ field: 'contact.field', key: 'plan', op: 'not_set' }], deal, contact), true)
  assert.equal(conditionsHold([{ field: 'contact.field', key: 'missing', op: 'is_set' }], deal, contact), false)
  assert.equal(conditionsHold([{ field: 'contact.lead_score', op: 'lte', value: '42' }, { field: 'contact.source', op: 'eq', value: 'ad' }], deal, contact), true)
  assert.equal(conditionsHold([{ field: 'contact.lead_score', op: 'lte', value: '42' }, { field: 'contact.source', op: 'eq', value: 'store' }], deal, contact), false)
  assert.equal(conditionsHold([{ field: 'deal.value', op: 'gt', value: '1' }], null, contact), false) // deal condition without a deal
  assert.equal(conditionsHold([], null, null), true)
})
test('message variables and fill', () => {
  const v = messageVars({ contact, deal: { title: 'Fit-out', value: 12500.5, currency: 'SAR' }, stageName: 'Proposal', ownerName: 'Omar' })
  assert.equal(v.first_name, 'Sara')
  assert.equal(v.phone, '+966500000001')
  assert.equal(v.deal_value, '12,500.5 SAR')
  assert.equal(v.city, 'Riyadh')
  assert.equal(fillTemplate('Hi {first_name}, {deal_title} is in {stage}. {unknown}', v), 'Hi Sara, Fit-out is in Proposal.')
})
/* ── Assignment ───────────────────────────────────────────── */

test('round-robin: next after the cursor, wraps around, stable order', () => {
  assert.equal(pickRoundRobin([U2, U1, U3], null), U1)
  assert.equal(pickRoundRobin([U2, U1, U3], U1), U2)
  assert.equal(pickRoundRobin([U2, U1, U3], U3), U1)
  assert.equal(pickRoundRobin([U2, U3], U1), U2) // cursor no longer in the pool
  assert.equal(pickRoundRobin([], U1), null)
})
test('by load: fewest open items, ties round-robin', () => {
  assert.equal(pickByLoad([U1, U2, U3], { [U1]: 5, [U2]: 1, [U3]: 4 }), U2)
  assert.equal(pickByLoad([U1, U2, U3], { [U1]: 2, [U2]: 2, [U3]: 9 }, U1), U2)
  assert.equal(pickByLoad([U1, U2], {}), U1)
})
test('hours: wall clock in a time zone and opening hours', () => {
  // 2026-12-14 is a Monday. 06:30 UTC = 09:30 in Riyadh (UTC+3).
  const now = new Date('2026-12-14T06:30:00Z')
  assert.deepEqual(wallClock(now, 'Asia/Riyadh'), { weekday: 1, minutes: 9 * 60 + 30 })
  assert.equal(withinHours(week([1, 2, 3, 4, 5], '09:00', '17:00', 'Asia/Riyadh'), now), true)
  assert.equal(withinHours(week([1, 2, 3, 4, 5], '09:00', '17:00', 'UTC'), now), false)
  assert.equal(withinHours(week([0], '00:00', '24:00', 'UTC'), now), false)
  assert.equal(withinHours(null, now), true)
})
test('hours: a shift past midnight belongs to the day it starts on', () => {
  const at = (iso: string) => new Date(iso)
  const late = week([1], '16:00', '00:00', 'UTC') // Monday until midnight
  assert.deepEqual(['2026-12-14T15:59:00Z', '2026-12-14T16:00:00Z', '2026-12-14T23:59:00Z', '2026-12-15T00:00:00Z'].map(x => withinHours(late, at(x))), [false, true, true, false])
  const night = week([6], '22:00', '06:00', 'UTC') // Saturday night into Sunday
  assert.deepEqual(['2026-12-19T05:00:00Z', '2026-12-19T22:00:00Z', '2026-12-20T05:59:00Z', '2026-12-20T06:00:00Z', '2026-12-20T22:30:00Z'].map(x => withinHours(night, at(x))), [false, true, true, false, false])
  assert.equal(withinHours(week([1], '00:00', '00:00', 'UTC'), at('2026-12-14T12:00:00Z')), true) // the whole day
  // Lead assignment reaches the person on the night shift.
  const shifts = [{ member_id: U1, timezone: 'UTC', days: night.days, is_active: true }]
  const pool = (x: string) => eligibleMembers({ people: [U1], pool: [], presence: [], shifts, respectAvailability: true, useShifts: true, now: at(x) })
  assert.deepEqual([pool('2026-12-20T03:00:00Z'), pool('2026-12-20T09:00:00Z')], [[U1], []])
  // A sequence step due outside waits for the next opening.
  assert.equal(nextOpenTime(at('2026-12-20T03:00:00Z'), night).toISOString(), '2026-12-20T03:00:00.000Z')
  assert.equal(nextOpenTime(at('2026-12-20T09:00:00Z'), night).toISOString(), '2026-12-26T22:00:00.000Z')
})
test('availability: away (with expiry) and shifts filter the pool', () => {
  const now = new Date('2026-12-14T06:30:00Z') // Monday 06:30 UTC
  const presence = [{ member_id: U2, status: 'away' }, { member_id: U3, status: 'away', away_until: '2026-12-14T06:00:00Z' }]
  assert.equal(effectiveStatus(presence[0], now), 'away')
  assert.equal(effectiveStatus(presence[1], now), 'available') // came back
  const shifts = [{ member_id: U1, timezone: 'UTC', days: week([1], '10:00', '18:00').days, is_active: true }]
  const base = { people: [U1, U2, U3], pool: [] as string[], presence, shifts, now }
  assert.deepEqual(eligibleMembers({ ...base, respectAvailability: true, useShifts: true }), [U3])
  assert.deepEqual(eligibleMembers({ ...base, respectAvailability: false, useShifts: true }), [U2, U3])
  assert.deepEqual(eligibleMembers({ ...base, respectAvailability: true, useShifts: false }), [U1, U3])
  assert.deepEqual(eligibleMembers({ ...base, pool: [U1, U2], respectAvailability: false, useShifts: false }), [U1, U2])
  // A paused schedule does not restrict anyone.
  assert.deepEqual(eligibleMembers({ ...base, shifts: [{ ...shifts[0], is_active: false }], respectAvailability: false, useShifts: true }), [U1, U2, U3])
})
test('availability page: open on every plan that skips people who are away', () => {
  const page = findActive(DASHBOARD_SECTIONS, '/dashboard/crm/shifts').item!
  const flags = { allow_lead_assignment: false, allow_routing_rules: false, allow_shifts: false, allow_team_chat: false }
  assert.equal(isItemLocked(page, { features: flags }), true)
  assert.equal(isItemLocked(page, { features: { ...flags, allow_lead_assignment: true } }), false) // Starter: no shift schedules
  assert.equal(isItemLocked(page, { features: { ...flags, allow_shifts: true } }), false)
})
test('language detection', () => {
  assert.equal(detectLanguage('السلام عليكم، كم السعر؟'), 'ar')
  assert.equal(detectLanguage('Merhaba, fiyat nedir?'), 'tr')
  assert.equal(detectLanguage('Bonjour, quel est le prix ?'), 'fr')
  assert.equal(detectLanguage('Hello, what is the price?'), 'en')
  for (const [lang, texts] of Object.entries({
    tr: ['Ne kadar?', 'kaç lira', 'Stokta var mı', 'çok güzel', 'ürün ne zaman gelir', 'Kargo ücreti ne kadar?', 'İYİ GÜNLER', 'siparisim nerede', 'için', 'Mavi beden M'],
    fr: ['Ça coûte combien ?', 'Je voudrais une taille M', 'C’est disponible à Paris ?', 'livraison gratuite', 'Où êtes-vous', 'Très bien, merci', 'commande reçue'],
    en: ['How much is it?', 'I need the blue one', 'Is it a bird', 'price please', 'delivery to Paris'],
    ar: ['كام السعر؟', 'Hello السلام عليكم ورحمة الله'],
  })) for (const x of texts) assert.equal(detectLanguage(x), lang, x)
  assert.equal(detectLanguage('👍 123'), null)
  assert.equal(detectLanguage(''), null)
})
test('routing rules: validation', () => {
  const ok = sanitizeRoutingRule({ name: 'Gulf', match_type: 'country', match_config: { countries: 'sa, ae,xyz' }, target_members: [U1, U1, 'bad'] })
  assert.equal(ok.ok, true)
  if (ok.ok) { assert.deepEqual(ok.rule.match_config, { countries: ['SA', 'AE'] }); assert.deepEqual(ok.rule.target_members, [U1]); assert.equal(ok.rule.strategy, 'round_robin') }
  const bad = sanitizeRoutingRule({ name: 'x', match_type: 'keyword', match_config: {}, target_members: [] })
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.deepEqual(bad.errors.map(e => e.code).sort(), ['keywords_required', 'required'])
  const lang = sanitizeRoutingRule({ name: 'x', match_type: 'language', match_config: { languages: ['AR', 'de'] }, target_members: [U1], set_priority: 'urgent' })
  assert.equal(lang.ok && JSON.stringify(lang.rule.match_config), JSON.stringify({ languages: ['ar'] }))
  assert.equal(lang.ok && lang.rule.set_priority, 'urgent')
})
test('routing rules: matching', () => {
  const ctx = { text: 'I want a PRICE for 200 units', contact: { tags: ['VIP'], lifecycle_stage: 'customer', source: 'store', variables: null }, openDealValue: 30000, fromAd: false, country: 'SA', language: 'en' }
  assert.equal(routingRuleMatches({ match_type: 'vip' }, ctx), true)
  assert.equal(routingRuleMatches({ match_type: 'high_value', match_config: { min_value: 25000 } }, ctx), true)
  assert.equal(routingRuleMatches({ match_type: 'high_value', match_config: { min_value: 50000 } }, ctx), false)
  assert.equal(routingRuleMatches({ match_type: 'keyword', match_config: { keywords: ['price', 'سعر'] } }, ctx), true)
  assert.equal(routingRuleMatches({ match_type: 'ad_source' }, ctx), false)
  assert.equal(routingRuleMatches({ match_type: 'ad_source' }, { ...ctx, fromAd: true }), true)
  assert.equal(routingRuleMatches({ match_type: 'country', match_config: { countries: ['AE', 'SA'] } }, ctx), true)
  assert.equal(routingRuleMatches({ match_type: 'language', match_config: { languages: ['ar'] } }, ctx), false)
  assert.equal(routingRuleMatches({ match_type: 'language', match_config: { languages: ['ar'] } }, { ...ctx, contact: { ...ctx.contact, variables: { language: 'Arabic' } } }), true)
  assert.equal(routingRuleMatches({ match_type: 'source', match_config: { sources: ['store'] } }, ctx), true)
  assert.equal(routingRuleMatches({ match_type: 'tag', match_config: { tags: ['vip'] } }, ctx), true)
  assert.equal(routingRuleMatches({ match_type: 'mystery' }, ctx), false)
})

/* ── No-reply alerts ──────────────────────────────────────── */

test('no-reply: due times, 24/7 and business hours', () => {
  const since = new Date('2026-12-14T16:50:00Z') // Monday 16:50 UTC
  const s = { noreply_minutes: 15, escalate_enabled: true, escalate_minutes: 30, noreply_business_hours: false, business_hours: null }
  const plain = noReplyDueTimes(since, s)
  assert.equal(plain.alertAt.toISOString(), '2026-12-14T17:05:00.000Z')
  assert.equal(plain.escalateAt!.toISOString(), '2026-12-14T17:35:00.000Z')
  // Business hours 09–17 UTC Mon–Fri: 10 min left today, 5 min tomorrow morning.
  const bh = noReplyDueTimes(since, { ...s, noreply_business_hours: true, business_hours: week([1, 2, 3, 4, 5]) })
  assert.equal(bh.alertAt.toISOString(), '2026-12-15T09:05:00.000Z')
  assert.equal(bh.escalateAt!.toISOString(), '2026-12-15T09:35:00.000Z')
  assert.equal(noReplyDueTimes(since, { ...s, escalate_enabled: false }).escalateAt, null)
})
test('no-reply: only a person’s answer counts', () => {
  assert.equal(isHumanReply({ source: 'live_chat', sent_by: U1 }), true)
  assert.equal(isHumanReply({ source: 'support_reply' }), true)
  assert.equal(isHumanReply({ source: 'api' }), true)
  assert.equal(isHumanReply(null), true)
  assert.equal(isHumanReply({ source: 'automation' }), false)
  assert.equal(isHumanReply({ source: 'chatbot' }), false)
  assert.equal(isHumanReply({ source: 'campaign' }), false)
  assert.equal(isHumanReply({ source: 'crm_sequence' }), false)
  for (const source of ['cod_confirmation', 'receipt_reader', 'commerce', 'opt_out_confirmation', 'journey', 'wa_flow', 'wa_flow_api', 'auto_campaign']) assert.equal(isHumanReply({ source }), false, source)
  assert.equal(isHumanReply({ source: 'support_reply', automated: true }), false) // the thank-you of a survey
  assert.equal(isHumanReply({ source: 'commerce', sent_by: U1 }), true) // a person sent the product
})
test('no-reply rule: "our last message" is one a person or the API sent', () => {
  for (const meta of [null, {}, { source: 'live_chat' }, { source: 'inbox', sent_by: U1 }, { source: 'api' }, { source: 'commerce', sent_by: U1 }]) assert.equal(isOurMessage(meta), true, JSON.stringify(meta))
  for (const source of ['automation', 'crm_sequence', 'chatbot', 'ai_assistant', 'campaign', 'journey', 'commerce', 'cod_confirmation', 'receipt_reader', 'appointments', 'auto_campaign', 'opt_out_confirmation', 'otp', 'wa_flow_dashboard']) assert.equal(isOurMessage({ source }), false, source)
  assert.equal(isOurMessage({ source: 'support_reply', automated: true }), false) // thanks for a survey answer
})

/* ── Sequences ────────────────────────────────────────────── */

test('steps: validation per kind', () => {
  assert.equal(sanitizeStep({ kind: 'text', config: { text: '' } }).ok, false)
  const tx = sanitizeStep({ kind: 'text', delay_minutes: -4, config: { text: 'Hi', template_name: 'Follow Up' } })
  assert.equal(tx.ok, true)
  if (tx.ok) { assert.equal(tx.step.delay_minutes, 0); assert.equal(tx.step.config.template_name, 'followup'); assert.equal(tx.step.config.template_lang, 'en') }
  assert.equal(sanitizeStep({ kind: 'template', config: {} }).ok, false)
  const tp = sanitizeStep({ kind: 'template', config: { template_name: 'promo', params: ['{name}', 2, ''] } })
  assert.deepEqual(tp.ok && tp.step.config.params, ['{name}', '', ''])
  assert.equal(sanitizeStep({ kind: 'media', config: { media_url: 'http://x.example/a.png' } }).ok, false)
  const md = sanitizeStep({ kind: 'media', config: { media_url: 'https://x.example/a.pdf', media_type: 'gif' } })
  assert.equal(md.ok && md.step.config.media_type, 'image')
  assert.equal(sanitizeStep({ kind: 'task', config: {} }).ok, false)
  assert.equal(sanitizeStep({ kind: 'sms', config: {} }).ok, false)
})
test('sequence: needs a name and 1–20 steps', () => {
  assert.equal(sanitizeSequence({ name: 'x', steps: [] }).ok, false)
  assert.equal(sanitizeSequence({ name: '', steps: [{ kind: 'text', config: { text: 'a' } }] }).ok, false)
  const many = sanitizeSequence({ name: 'x', steps: Array.from({ length: 21 }, () => ({ kind: 'text', config: { text: 'a' } })) })
  assert.equal(many.ok, false)
  const ok = sanitizeSequence({ name: ' Nurture ', stop_on_reply: false, send_window: week([1]), steps: [{ kind: 'text', config: { text: 'a' } }] })
  assert.equal(ok.ok, true)
  if (ok.ok) { assert.equal(ok.seq.name, 'Nurture'); assert.equal(ok.seq.stop_on_reply, false); assert.equal(ok.seq.send_window?.days[1].open, true); assert.equal(ok.steps!.length, 1) }
  const partial = sanitizeSequence({ is_active: false }, true)
  assert.equal(partial.ok && partial.steps, undefined)
})
test('sequence timing: delay, then into the send window', () => {
  const from = new Date('2026-12-14T16:30:00Z') // Monday
  assert.equal(stepDueAt(from, 60).toISOString(), '2026-12-14T17:30:00.000Z')
  const w = week([1, 2, 3, 4, 5]) // 09–17 UTC
  assert.equal(stepDueAt(from, 15, w).toISOString(), '2026-12-14T16:45:00.000Z') // still open
  assert.equal(stepDueAt(from, 60, w).toISOString(), '2026-12-15T09:00:00.000Z') // next morning
  // Friday evening → Monday morning
  assert.equal(nextOpenTime(new Date('2026-12-18T20:00:00Z'), w).toISOString(), '2026-12-21T09:00:00.000Z')
  assert.equal(nextOpenTime(from, null).toISOString(), from.toISOString())
  const closed = week([])
  assert.equal(neverOpen(closed), true)
  assert.ok(nextOpenTime(from, closed) > from) // no open day: held, not sent at once
  assert.deepEqual(sanitizeSequence({ send_window: closed }, true), { ok: false, errors: [{ field: 'send_window', code: 'no_open_day' }] })
})
test('sequence stops: reply, deal closed, booking, payment (only when enabled)', () => {
  const all = { stop_on_reply: true, stop_on_booking: true, stop_on_payment: true, stop_on_deal_closed: true }
  const none = { replied: false, booked: false, paid: false, dealStatus: 'open' as const }
  assert.equal(stopReason(all, none), null)
  assert.equal(stopReason(all, { ...none, replied: true }), 'reply')
  assert.equal(stopReason(all, { ...none, dealStatus: 'won' }), 'deal_won')
  assert.equal(stopReason(all, { ...none, dealStatus: 'lost' }), 'deal_lost')
  assert.equal(stopReason(all, { ...none, booked: true }), 'booking')
  assert.equal(stopReason(all, { ...none, paid: true }), 'payment')
  assert.equal(stopReason({ ...all, stop_on_reply: false }, { ...none, replied: true }), null)
  assert.equal(stopReason({ ...all, stop_on_deal_closed: false }, { ...none, dealStatus: 'won' }), null)
})
test('delay split', () => {
  assert.deepEqual(splitDelay(1 * 1440 + 3 * 60 + 5), { days: 1, hours: 3, minutes: 5 })
  assert.deepEqual(splitDelay(-3), { days: 0, hours: 0, minutes: 0 })
})

/* ── Team chat ────────────────────────────────────────────── */

test('team chat: dm key, refs, mentions', () => {
  assert.equal(dmKey(U2, U1), `${U1}:${U2}`)
  assert.equal(dmKey(U1, U2), dmKey(U2, U1))
  const refs = sanitizeRefs([{ type: 'deal', id: ST, label: 'A' }, { type: 'deal', id: ST, label: 'dup' }, { type: 'file', id: ST }, { type: 'conversation', id: 'bad' }, ...Array.from({ length: 6 }, (_, i) => ({ type: 'contact', id: `0000000${i}-0000-4000-8000-000000000000` }))])
  assert.equal(refs.length, 5)
  assert.deepEqual(refs[0], { type: 'deal', id: ST, label: 'A' })
  assert.deepEqual(extractMentions(`hi @[Omar Saleh](${U2}) and @[Nour](${U3}) @[Omar](${U2}) @[x](nope)`), [U2, U3])
})

test('team chat: a colleague who wrote just before me is shown once, in the order of writing', () => {
  const [first, colleague, mine] = ['01', '02.5', '02.512345'].map(s => ({ id: s, created_at: `2026-03-01T10:00:${s}+00:00` }))
  const sent = mergeMessages([first], [mine])
  assert.deepEqual(mergeMessages(sent, [colleague, mine]), [first, colleague, mine])
  assert.deepEqual(mergeMessages(sent, [{ ...mine, body: 'edited' } as typeof mine]), [first, { ...mine, body: 'edited' }])
})

test('team chat: people see "@Name", the message keeps who it was', () => {
  const people = [{ id: U1, name: 'Omar' }, { id: U2, name: 'Omar Saleh' }, { id: U3, name: 'سارة (مبيعات)' }]
  assert.equal(storedMentions('@Omar Saleh, ask @Omar', [], people), `@[Omar Saleh](${U2}), ask @[Omar](${U1})`)
  assert.equal(storedMentions('يا @سارة مبيعات ردي', [], people), `يا @[سارة مبيعات](${U3}) ردي`)
  assert.equal(storedMentions('mail me@Omar or @Omarion', [], people), 'mail me@Omar or @Omarion')
  // Two people of one name: only the ones chosen from the list, in order.
  const twins = [{ id: U1, name: 'Nour' }, { id: U2, name: 'Nour' }]
  assert.equal(storedMentions('@Nour', [], twins), '@Nour')
  assert.equal(storedMentions('@Nour and @Nour', [{ id: U2, name: 'Nour' }, { id: U1, name: 'Nour' }], twins), `@[Nour](${U2}) and @[Nour](${U1})`)
  // Editing: out and back without a change, also for someone who left.
  const body = `hi @[Omar](${U2}) and @[Gone](${ST})`
  const { text, mentioned } = readableMentions(body)
  assert.equal(text, 'hi @Omar and @Gone')
  assert.equal(storedMentions(text, mentioned, people), body)
})
