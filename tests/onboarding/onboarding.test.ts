import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isSamplePhone, sampleRows } from '../../lib/onboarding/sample'
import { buildChecklist, sanitizeState, WIZARD_STEPS } from '../../lib/onboarding/state'
import { sanitizeLifecycleLabels } from '../../lib/onboarding/lifecycle'
import { onboardingPlanFrom, underLimit } from '../../lib/onboarding/plan'

test('sample rows are labelled and unreachable', () => {
  for (const l of ['en', 'ar', 'fr', 'tr'] as const) {
    const { people, deals } = sampleRows(l, 42)
    assert.ok(people.length >= 5)
    assert.equal(new Set(people.map(p => p.phone)).size, people.length)
    for (const p of people) {
      assert.ok(isSamplePhone(p.phone), p.phone)
      assert.match(p.phone, /^999\d{9}$/)
      assert.match(p.name, /\((sample|عينة|exemple|örnek)\)$/)
    }
    for (const d of deals) assert.ok(d.contact < people.length)
  }
  assert.equal(isSamplePhone('+999 123'), true)
  assert.equal(isSamplePhone('9715550000'), false)
})

test('checklist: facts win, skipped only when not done', () => {
  const facts = { industry: true, number: false, contacts: true, team: false, template: false }
  const c = buildChecklist(facts, { team: 'skipped', contacts: 'skipped' })
  assert.deepEqual(c.map(x => x.id), [...WIZARD_STEPS])
  assert.equal(c.find(x => x.id === 'team')!.skipped, true)
  assert.equal(c.find(x => x.id === 'contacts')!.skipped, false)
  assert.equal(c.find(x => x.id === 'contacts')!.done, true)
})

test('state sanitizer drops unknown values', () => {
  const s = sanitizeState({ industry: 'bakery', steps: { team: 'skipped', number: 'maybe', x: 'done' }, completed_at: 5 })
  assert.equal(s.industry, null)
  assert.deepEqual(s.steps, { team: 'skipped' })
  assert.equal(s.completed_at, null)
  assert.equal(sanitizeState({ industry: 'gym' }).industry, 'gym')
})

test('lifecycle labels sanitizer', () => {
  assert.deepEqual(sanitizeLifecycleLabels({ lead: '  Inquiry  ', vip: '', foo: 'x', customer: 'a'.repeat(60) }), { lead: 'Inquiry', customer: 'a'.repeat(40) })
})

test('plan gating: explicit true only, templates for accounts without a plan', () => {
  assert.equal(onboardingPlanFrom(null).features.allow_industry_templates, true)
  assert.equal(onboardingPlanFrom(null).features.allow_lead_forms, false)
  assert.equal(onboardingPlanFrom({ allow_wa_flows: 'true' }).features.allow_wa_flows, false)
  assert.equal(onboardingPlanFrom({ allow_industry_templates: false }).features.allow_industry_templates, false)
  assert.equal(onboardingPlanFrom({ max_lead_forms: -1 }).limits.max_lead_forms, -1)
  assert.equal(underLimit(-1, 999), true)
  assert.equal(underLimit(0, 0), false)
  assert.equal(underLimit(3, 2), true)
  assert.equal(underLimit(3, 3), false)
})
