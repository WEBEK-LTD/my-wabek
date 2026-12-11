// Run: node scripts/run-ts-tests.mjs tests/pricing
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import { join } from 'path'
import { buildCompare, cellFor, formatCell, planHighlights, COMPARE_GROUPS, type PlanRow } from '../../lib/pricing/compare'

// Column values as seeded by migrations 100 / 110 / 166 for the standard tiers.
const free: PlanRow = { id: 'f', name: 'Free', allow_crm: true, max_pipelines: 1, max_open_deals: 10, allow_crm_api: false,
  allow_crm_customers: false, max_crm_custom_fields: 0, allow_helpdesk: false, max_file_storage_mb: 0, allow_contact_files: false }
const starter: PlanRow = { id: 's', name: 'Starter', allow_crm: true, max_pipelines: 2, max_open_deals: 250, allow_crm_api: false,
  allow_crm_customers: true, max_crm_custom_fields: 10, allow_helpdesk: false, max_file_storage_mb: 0, allow_contact_files: false }
const pro: PlanRow = { id: 'p', name: 'Pro', allow_crm: true, max_pipelines: 10, max_open_deals: 5000, allow_crm_api: true,
  allow_crm_customers: true, max_crm_custom_fields: 50, allow_helpdesk: false, max_file_storage_mb: 2048, allow_contact_files: true }
const business: PlanRow = { id: 'b', name: 'Business', allow_crm: true, max_pipelines: -1, max_open_deals: -1, allow_crm_api: true,
  allow_crm_customers: true, max_crm_custom_fields: -1, allow_helpdesk: true, max_file_storage_mb: 20480, allow_contact_files: true }
const plans = [free, starter, pro, business]

const TEXT = { unlimited: 'Unlimited', perMonth: '{n} / mo', perCart: '{n} per cart', gb: '{n} GB', mb: '{n} MB' }

test('cells: -1 is unlimited, 0 / false / missing are not included', () => {
  const pipelines = { id: 'pipelines', gate: 'allow_crm', limit: 'max_pipelines' }
  assert.deepEqual(cellFor(business, pipelines), { kind: 'unlimited', unit: undefined })
  assert.deepEqual(cellFor(starter, pipelines), { kind: 'limit', value: 2, unit: undefined })
  assert.deepEqual(cellFor({ ...starter, allow_crm: false }, pipelines), { kind: 'no' })
  assert.deepEqual(cellFor({ id: 'x', name: 'X' }, pipelines), { kind: 'no' })
  assert.deepEqual(cellFor(free, { id: 'custom_fields', limit: 'max_crm_custom_fields' }), { kind: 'no' })
  assert.deepEqual(cellFor(pro, { id: 'crm_api', gate: 'allow_crm_api' }), { kind: 'yes' })
  // Gate on but the limit column was never migrated: included, cap unknown.
  assert.deepEqual(cellFor({ id: 'x', name: 'X', allow_crm: true }, pipelines), { kind: 'yes' })
  // Numeric strings (Postgres numeric) and placeholder "no limit" values.
  assert.deepEqual(cellFor({ id: 'x', name: 'X', max_contacts: '1000000' }, { id: 'contacts', limit: 'max_contacts' }), { kind: 'unlimited', unit: undefined })
})

test('groups: rows only for columns present on some plan and included by some plan', () => {
  const groups = buildCompare(plans)
  const ids = groups.map(g => g.id)
  assert.deepEqual(ids, ['crm', 'customers', 'support'])
  const crm = groups.find(g => g.id === 'crm')!
  assert.deepEqual(crm.rows.map(r => r.id), ['crm', 'pipelines', 'open_deals', 'crm_api'])
  assert.equal(crm.rows[1].cells.length, 4)
  // Columns absent from every plan row (e.g. commerce not migrated) produce no group.
  assert.equal(groups.some(g => g.id === 'commerce'), false)
  // A column present but false on every plan is hidden.
  const none = buildCompare(plans.map(p => ({ ...p, allow_helpdesk: false })))
  assert.equal(none.some(g => g.id === 'support'), false)
  assert.deepEqual(buildCompare([]), [])
})

test('group order follows COMPARE_GROUPS', () => {
  const all = buildCompare([{ id: 'x', name: 'X', max_messages_month: 500, allow_crm: true, allow_onboarding: true, allow_industry_templates: true }])
  const order = COMPARE_GROUPS.map(g => g.id)
  const got = all.map(g => g.id)
  assert.deepEqual(got, [...got].sort((a, b) => order.indexOf(a) - order.indexOf(b)))
})

test('formatCell: unlimited, per month, storage', () => {
  assert.equal(formatCell({ kind: 'unlimited' }, TEXT), 'Unlimited')
  assert.equal(formatCell({ kind: 'limit', value: 5000 }, TEXT), '5,000')
  assert.equal(formatCell({ kind: 'limit', value: 300, unit: 'month' }, TEXT), '300 / mo')
  assert.equal(formatCell({ kind: 'limit', value: 3, unit: 'per_cart' }, TEXT), '3 per cart')
  assert.equal(formatCell({ kind: 'limit', value: 2048, unit: 'mb' }, TEXT), '2 GB')
  assert.equal(formatCell({ kind: 'limit', value: 500, unit: 'mb' }, TEXT), '500 MB')
  assert.equal(formatCell({ kind: 'yes' }, TEXT), '')
  assert.equal(formatCell({ kind: 'no' }, TEXT), '')
})

test('highlights: what each plan adds over the previous one', () => {
  const groups = buildCompare(plans)
  const ids = (i: number) => planHighlights(groups, i, 10).map(h => h.rowId)
  assert.deepEqual(ids(0), ['crm', 'pipelines', 'open_deals'])
  // Starter: bigger pipeline / deal caps + customer profiles; not the unchanged CRM flag.
  assert.ok(ids(1).includes('customers'))
  assert.ok(!ids(1).includes('crm'))
  assert.ok(ids(3).includes('helpdesk'))
  // Newly unlocked features first, then one item per group, capped.
  assert.deepEqual(planHighlights(groups, 3, 3).map(h => h.rowId), ['helpdesk', 'pipelines', 'custom_fields'])
  assert.equal(planHighlights(groups, 1, 1)[0].rowId, 'customers')
})

test('every comparison group and row has a label in en, ar, fr and tr', () => {
  const src = readFileSync(join(__dirname, '../../locales/public/pricing-crm.ts'), 'utf8')
  const blocks: Record<string, string> = {}
  for (const lang of ['en', 'ar', 'fr', 'tr']) {
    const start = src.indexOf(`\n  ${lang}: {`)
    assert.ok(start >= 0, `missing ${lang} block`)
    const end = src.indexOf('\n  },', start)
    blocks[lang] = src.slice(start, end)
  }
  const keys = ['per_day', ...COMPARE_GROUPS.flatMap(g => [`group_${g.id}`, ...g.rows.map(r => `row_${r.id}`)])]
  for (const [lang, block] of Object.entries(blocks)) {
    const missing = keys.filter(k => !new RegExp(`\\n\\s+${k}:`).test(block))
    assert.deepEqual(missing, [], `${lang} is missing labels`)
  }
})
