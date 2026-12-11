// Run: node --experimental-strip-types --no-warnings --import ./scripts/ts-test-loader.mjs --test tests/platform-growth/trial.test.ts
// Focus: the downgrade gating of the 14-day full-plan trial (#129).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  daysLeft, dueTrialReminders, effectiveCap, isReadOnlyRank, onlyAllowedKeys, pickTrialPlan, readOnlyCount, readOnlyIds,
  sanitizeTrialSettings, trialEligibility, trialOutcome, DEFAULT_TRIAL_SETTINGS, type EligibilityInput,
} from '@/lib/platform-growth/trial/core'

const DAY = 86400000
const base: EligibilityInput = {
  settings: { enabled: true, days: 14, plan_id: null },
  hadTrial: false, hadSubscription: false, planExpiresAt: null, onFreePlan: true,
  referredByReseller: false, resellerMode: null, hasTrialPlan: true,
}

test('settings: off by default, days clamped, bad plan id dropped', () => {
  assert.equal(DEFAULT_TRIAL_SETTINGS.enabled, false)
  assert.deepEqual(sanitizeTrialSettings(null), { enabled: false, days: 14, plan_id: null })
  assert.equal(sanitizeTrialSettings({ days: 0 }).days, 1)
  assert.equal(sanitizeTrialSettings({ days: 400 }).days, 60)
  assert.equal(sanitizeTrialSettings({ enabled: 'yes' }).enabled, false)
  assert.equal(sanitizeTrialSettings({ plan_id: 'x; drop' }).plan_id, null)
  assert.equal(sanitizeTrialSettings('{"enabled":true,"days":7}').days, 7)
})

test('eligibility: new free account gets the trial when it is on', () => {
  assert.deepEqual(trialEligibility(base), { ok: true })
  assert.deepEqual(trialEligibility({ ...base, settings: { ...base.settings, enabled: false } }), { ok: false, reason: 'disabled' })
})

test('eligibility: never a double trial', () => {
  assert.equal((trialEligibility({ ...base, hadTrial: true }) as { reason: string }).reason, 'already_trialed')
  assert.equal((trialEligibility({ ...base, hadSubscription: true }) as { reason: string }).reason, 'had_subscription')
  // A reseller invite already granted its own trial plan (plan_expires_at set).
  assert.equal((trialEligibility({ ...base, planExpiresAt: new Date().toISOString() }) as { reason: string }).reason, 'has_plan_expiry')
  assert.equal((trialEligibility({ ...base, onFreePlan: false }) as { reason: string }).reason, 'not_free')
  assert.equal((trialEligibility({ ...base, hasTrialPlan: false }) as { reason: string }).reason, 'no_plan')
})

test('eligibility: reseller customers follow the reseller choice; the admin switch stays the master', () => {
  const r = { ...base, referredByReseller: true }
  assert.deepEqual(trialEligibility({ ...r, resellerMode: null }), { ok: true })
  assert.deepEqual(trialEligibility({ ...r, resellerMode: 'inherit' }), { ok: true })
  assert.deepEqual(trialEligibility({ ...r, resellerMode: 'on' }), { ok: true })
  assert.equal((trialEligibility({ ...r, resellerMode: 'off' }) as { reason: string }).reason, 'reseller_off')
  assert.equal((trialEligibility({ ...r, resellerMode: 'on', settings: { ...base.settings, enabled: false } }) as { reason: string }).reason, 'disabled')
  // 'off' only concerns the reseller's own customers.
  assert.deepEqual(trialEligibility({ ...base, resellerMode: 'off' }), { ok: true })
})

test('trial plan: configured active paid plan, else the most expensive', () => {
  const plans = [
    { id: 'f', name: 'Free', price_monthly: 0, is_active: true },
    { id: 's', name: 'Starter', price_monthly: 29, is_active: true },
    { id: 'b', name: 'Business', price_monthly: 199, is_active: true },
    { id: 'x', name: 'Legacy', price_monthly: 499, is_active: false },
  ]
  assert.equal(pickTrialPlan(plans, null)?.id, 'b')
  assert.equal(pickTrialPlan(plans, 's')?.id, 's')
  assert.equal(pickTrialPlan(plans, 'x')?.id, 'b') // inactive configured plan → top plan
  assert.equal(pickTrialPlan(plans, 'f')?.id, 'b') // Free is never a trial plan
  assert.equal(pickTrialPlan([plans[0]], null), null)
})

test('reminders: day 10 and day 13 of a 14-day trial, once each', () => {
  const start = Date.parse('2026-12-01T10:00:00Z')
  const end = start + 14 * DAY
  assert.deepEqual(dueTrialReminders({ startedAt: start, endsAt: end, now: start + 9 * DAY, sent: [] }), { send: null, mark: [] })
  assert.deepEqual(dueTrialReminders({ startedAt: start, endsAt: end, now: start + 10 * DAY, sent: [] }), { send: 'day10', mark: ['day10'] })
  assert.deepEqual(dueTrialReminders({ startedAt: start, endsAt: end, now: start + 11 * DAY, sent: ['day10'] }), { send: null, mark: [] })
  assert.deepEqual(dueTrialReminders({ startedAt: start, endsAt: end, now: start + 13 * DAY + 1, sent: ['day10'] }), { send: 'day13', mark: ['day13'] })
  // Cron was down: only the later reminder is sent, both are marked.
  assert.deepEqual(dueTrialReminders({ startedAt: start, endsAt: end, now: start + 13.5 * DAY, sent: [] }), { send: 'day13', mark: ['day10', 'day13'] })
  // After the end no reminder (the "ended" email takes over).
  assert.deepEqual(dueTrialReminders({ startedAt: start, endsAt: end, now: end + 1, sent: [] }), { send: null, mark: [] })
  // A 3-day trial: the "4 days left" point is before the start → skipped.
  assert.deepEqual(dueTrialReminders({ startedAt: start, endsAt: start + 3 * DAY, now: start + 2 * DAY + 1, sent: [] }), { send: 'day13', mark: ['day13'] })
  assert.equal(daysLeft(end, start + 10 * DAY), 4)
  assert.equal(daysLeft(end, end + 5), 0)
})

test('outcome: paid = converted, end or plan removed = expired', () => {
  const p = { trialPlanId: 'b', userPlanId: 'b', userPlanIsFree: false, hasLiveSubscription: false, endsAt: 1000, now: 500 }
  assert.equal(trialOutcome(p), 'active')
  assert.equal(trialOutcome({ ...p, hasLiveSubscription: true }), 'converted')
  assert.equal(trialOutcome({ ...p, hasLiveSubscription: true, now: 2000 }), 'converted')
  assert.equal(trialOutcome({ ...p, userPlanId: 's' }), 'converted') // another paid plan (gift / admin)
  assert.equal(trialOutcome({ ...p, now: 1000 }), 'expired')
  assert.equal(trialOutcome({ ...p, userPlanId: null, userPlanIsFree: true }), 'expired')
})

test('limits: same reading as checkPlanLimit (-1 / 0 / n)', () => {
  assert.equal(effectiveCap(-1, false), null)
  assert.equal(effectiveCap(null, false), null)
  assert.equal(effectiveCap('abc', false), null)
  assert.equal(effectiveCap(0, false), null)  // 0 = not set = unlimited by default
  assert.equal(effectiveCap(0, true), 0)      // PLAN_LIMIT_ZERO=none
  assert.equal(effectiveCap(500, false), 500)
  assert.equal(effectiveCap('2', true), 2)
})

test('over-limit: the oldest N stay editable, the rest are read-only', () => {
  const recs = [
    { id: 'c', created_at: '2026-12-03T00:00:00Z' },
    { id: 'a', created_at: '2026-12-01T00:00:00Z' },
    { id: 'e', created_at: '2026-12-05T00:00:00Z' },
    { id: 'b2', created_at: '2026-12-02T00:00:00Z' },
    { id: 'b1', created_at: '2026-12-02T00:00:00Z' }, // same time: id breaks the tie
  ]
  assert.deepEqual(readOnlyIds(recs, 3), ['c', 'e'])
  assert.deepEqual(readOnlyIds(recs, 5), [])
  assert.deepEqual(readOnlyIds(recs, 0), ['a', 'b1', 'b2', 'c', 'e'])
  assert.deepEqual(readOnlyIds(recs, null), [])
  assert.equal(readOnlyCount(5, 3), 2)
  assert.equal(readOnlyCount(2, 3), 0)
  assert.equal(readOnlyCount(10, null), 0)
  // rank = number of older records (what the server counts)
  assert.equal(isReadOnlyRank(2, 3), false)
  assert.equal(isReadOnlyRank(3, 3), true)
  assert.equal(isReadOnlyRank(1000, null), false)
})

test('over-limit: opt-out / block stay possible on a read-only contact', () => {
  const allowed = ['opted_out', 'is_blocked']
  assert.equal(onlyAllowedKeys({ opted_out: true }, allowed), true)
  assert.equal(onlyAllowedKeys({ opted_out: true, is_blocked: false }, allowed), true)
  assert.equal(onlyAllowedKeys({ opted_out: true, name: 'x' }, allowed), false)
  assert.equal(onlyAllowedKeys({}, allowed), false)
  assert.equal(onlyAllowedKeys(null, allowed), false)
})
