import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PACK_LIST, PACKS, packSummary } from '../../lib/onboarding/packs'
import { PACK_IDS } from '../../lib/onboarding/packs/types'
import { automationNodes, emptySnapshot, mergeLifecycleLabels, planPack, summarize, validatePack, type PackCaps } from '../../lib/onboarding/pack-plan'
import { automationFlowSchema } from '../../lib/automation-engine'
import { sanitizeFieldDefinition } from '../../lib/crm/core'

const ALL: PackCaps = { crm: true, maxPipelines: -1, crmCustomers: true, maxFields: -1, maxQuickReplies: -1, automation: true, appointments: true, knowledgeBase: true, maxArticles: -1 }
const FREE: PackCaps = { crm: true, maxPipelines: 1, crmCustomers: false, maxFields: 0, maxQuickReplies: 10, automation: false, appointments: false, knowledgeBase: false, maxArticles: 0 }

test('every industry pack is registered and valid', () => {
  assert.deepEqual(PACK_LIST.map(p => p.id), [...PACK_IDS])
  for (const p of PACK_LIST) assert.deepEqual(validatePack(p), [], p.id)
})

test('message template names are unique across packs', () => {
  const names = PACK_LIST.flatMap(p => p.messageTemplates.map(m => m.name))
  assert.equal(new Set(names).size, names.length)
})

test('pack fields pass the CRM field sanitizer in every language', () => {
  for (const p of PACK_LIST) for (const f of p.fields) for (const l of ['en', 'ar', 'fr', 'tr'] as const) {
    const r = sanitizeFieldDefinition({ key: f.key, label: f.label[l], type: f.type, options: f.options?.[l] || [], currency: f.type === 'currency' ? 'USD' : undefined })
    assert.ok(r.ok, `${p.id}.${f.key} (${l}): ${JSON.stringify(r)}`)
  }
})

test('automation presets are valid automation flows', () => {
  for (const p of PACK_LIST) for (const a of p.automations) for (const l of ['en', 'ar'] as const) {
    const tag = a.tag ? p.tags.find(x => x.key === a.tag)!.name[l] : null
    const r = automationFlowSchema.safeParse({ name: a.name[l], instance_id: null, trigger_type: 'keyword', trigger_value: a.keywords[l], nodes: automationNodes(a.reply[l], tag), is_active: false })
    assert.ok(r.success, `${p.id}.${a.key}`)
  }
  assert.deepEqual(automationNodes('hi').map(n => n.type), ['send_message', 'end'])
  assert.deepEqual(automationNodes('hi', 'vip').map(n => n.type), ['send_message', 'tag_contact', 'end'])
})

test('fresh account with every feature: everything is created or stored', () => {
  const p = PACKS.real_estate
  const items = planPack(p, 'en', emptySnapshot(), ALL)
  const s = summarize(items)
  assert.equal(s.skip, 0)
  assert.equal(s.installed + s.adopt, 0)
  assert.equal(s.store, p.tags.length + p.messageTemplates.length)
  assert.equal(items.filter(i => i.kind === 'automation' && i.action === 'create').length, p.automations.length)
})

test('applying twice is a no-op (installed items)', () => {
  const p = PACKS.salon
  const first = planPack(p, 'ar', emptySnapshot(), ALL)
  const snap = emptySnapshot()
  for (const i of first) snap.installed[`${i.kind}:${i.key}`] = i.action === 'store' ? null : 'id-' + i.key
  const second = planPack(p, 'ar', snap, ALL)
  assert.ok(second.every(i => i.action === 'installed'), JSON.stringify(second.filter(i => i.action !== 'installed')))
})

test('existing objects with the same name are adopted, never duplicated', () => {
  const p = PACKS.real_estate
  const snap = emptySnapshot()
  snap.pipelinesByName['property deals'] = 'pipe-1'
  snap.fieldsByKey.budget = 'field-1'
  snap.quickRepliesByShortcut.qualify = 'qr-1'
  snap.lifecycleLabels.lead = 'Prospect'
  const items = planPack(p, 'en', snap, ALL)
  const get = (k: string, key: string) => items.find(i => i.kind === k && i.key === key)!
  assert.equal(get('pipeline', 'sales').action, 'adopt')
  assert.equal(get('pipeline', 'sales').refId, 'pipe-1')
  assert.equal(get('field', 'budget').action, 'adopt')
  assert.equal(get('quick_reply', 'qualify').action, 'adopt')
  assert.equal(get('lifecycle', 'lead').action, 'adopt')
  assert.equal(get('lifecycle', 'qualified').action, 'create')
})

test('plan limits and features: skip or store, never over the limit', () => {
  const p = PACKS.clinic
  const snap = emptySnapshot()
  snap.counts.pipelines = 1
  const items = planPack(p, 'fr', snap, FREE)
  assert.ok(items.filter(i => i.kind === 'pipeline').every(i => i.action === 'skip' && i.reason === 'plan_limit'))
  assert.ok(items.filter(i => i.kind === 'field').every(i => i.action === 'skip' && i.reason === 'plan_feature'))
  assert.ok(items.filter(i => i.kind === 'appointment_service').every(i => i.action === 'skip'))
  assert.ok(items.filter(i => i.kind === 'kb_article').every(i => i.action === 'skip'))
  // No automation feature: kept as presets, installed on a later apply.
  assert.equal(items.filter(i => i.kind === 'automation').length, 0)
  assert.equal(items.filter(i => i.kind === 'automation_preset' && i.action === 'store').length, p.automations.length)
  // Field cap counts what this apply creates too.
  const capped = planPack(PACKS.real_estate, 'en', emptySnapshot(), { ...ALL, maxFields: 2 })
  assert.equal(capped.filter(i => i.kind === 'field' && i.action === 'create').length, 2)
  assert.equal(capped.filter(i => i.kind === 'field' && i.action === 'skip').length, PACKS.real_estate.fields.length - 2)
})

test('lifecycle labels never overwrite the account wording', () => {
  const out = mergeLifecycleLabels({ lead: 'Prospect' }, PACKS.real_estate, 'en')
  assert.equal(out.lead, 'Prospect')
  assert.equal(out.customer, 'Buyer / tenant')
})

test('pack summary counts', () => {
  const s = packSummary(PACKS.real_estate, 'tr')
  assert.equal(s.name, 'Emlak')
  assert.equal(s.counts.stages, 6)
})
