import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FakeDb, asDb } from './fake-db'
import { ManualActivationError, activateManualPlan, defaultPeriodEnd, parseManualActivation } from '../../lib/billing/manual-activation'
import { dueExpiryReminder, reminderTag } from '../../lib/billing/manual-reminders'

const U = '11111111-1111-4111-8111-111111111111'
const ADMIN = '99999999-9999-4999-8999-999999999999'
const PRO = 'aaaaaaaa-0000-4000-8000-000000000002'
const FREE = 'aaaaaaaa-0000-4000-8000-000000000000'
const NOW = Date.parse('2026-12-21T12:00:00Z')
const DAY = 86_400_000

const body = (o: Record<string, unknown> = {}) => ({ user_id: U, plan_id: PRO, billing_cycle: 'yearly', period_end: new Date(NOW + 365 * DAY).toISOString(), amount: '7580.5', currency: 'egp', method: 'instapay', reference: '  TRX-1  ', note: '', ...o })

test('form validation', () => {
  const v = parseManualActivation(body(), NOW)
  assert.equal(v.billing_cycle, 'yearly'); assert.equal(v.amount, 7580.5); assert.equal(v.currency, 'EGP')
  assert.equal(v.method, 'instapay'); assert.equal(v.reference, 'TRX-1'); assert.equal(v.note, null)
  assert.equal(parseManualActivation(body({ amount: '', currency: 'EGP' }), NOW).currency, null, 'no amount → no currency')
  assert.equal(parseManualActivation(body({ currency: '' }), NOW).currency, 'USD', 'amount without currency → USD')
  const bad: [Record<string, unknown>, string][] = [
    [{ plan_id: '' }, 'plan_required'], [{ billing_cycle: 'weekly' }, 'cycle_required'], [{ period_end: 'nope' }, 'period_end_required'],
    [{ period_end: new Date(NOW - DAY).toISOString() }, 'period_end_past'], [{ period_end: new Date(NOW + 4 * 366 * DAY).toISOString() }, 'period_end_too_far'],
    [{ method: 'paypal' }, 'method_required'], [{ amount: '-3' }, 'invalid_amount'], [{ currency: 'EUROS' }, 'invalid_currency'], [{ user_id: 'x' }, 'invalid_input'],
  ]
  for (const [o, code] of bad) assert.throws(() => parseManualActivation(body(o), NOW), (e: ManualActivationError) => e.code === code, code)
})

test('default period end: one month / one year', () => {
  assert.equal(defaultPeriodEnd('monthly', new Date('2026-01-15T00:00:00Z')).slice(0, 10), '2026-02-15')
  assert.equal(defaultPeriodEnd('yearly', new Date('2026-01-15T00:00:00Z')).slice(0, 10), '2027-01-15')
})

function world() {
  return new FakeDb({
    users: [{ id: U, plan_id: null, plan_expires_at: null, sub_account_of: null }],
    plans: [{ id: PRO, name: 'Pro', price_monthly: 79 }, { id: FREE, name: 'Free', price_monthly: 0 }],
    subscriptions: [],
    manual_payments: [],
  })
}

test('activation sets the plan, the manual subscription row and the payment ledger', async () => {
  const db = world()
  const input = parseManualActivation(body({ period_end: new Date(Date.now() + 30 * DAY).toISOString(), billing_cycle: 'monthly' }))
  const r = await activateManualPlan(asDb(db), input, ADMIN)
  assert.equal(r.plan_name, 'Pro'); assert.ok(r.payment_id)
  const u = db.tables.users[0]
  assert.equal(u.plan_id, PRO); assert.equal(u.plan_expires_at, input.period_end)
  const s = db.tables.subscriptions[0]
  assert.equal(s.stripe_subscription_id, null); assert.equal(s.status, 'active'); assert.equal(s.billing_cycle, 'monthly')
  assert.equal(s.current_period_end, input.period_end); assert.equal(s.payment_method, 'instapay'); assert.equal(s.manual_payment_id, r.payment_id)
  assert.deepEqual(s.expiry_reminders_sent, [])
  const pay = db.tables.manual_payments[0]
  assert.equal(pay.amount, 7580.5); assert.equal(pay.currency, 'EGP'); assert.equal(pay.created_by, ADMIN); assert.equal(pay.reference, 'TRX-1')
  // Renewal refreshes the same row (one subscriptions row per user) and re-arms reminders.
  db.tables.subscriptions[0].expiry_reminders_sent = ['7d:2027-01-20']
  await activateManualPlan(asDb(db), parseManualActivation(body()), ADMIN)
  assert.equal(db.tables.subscriptions.length, 1); assert.equal(db.tables.subscriptions[0].billing_cycle, 'yearly')
  assert.deepEqual(db.tables.subscriptions[0].expiry_reminders_sent, [])
  assert.equal(db.tables.manual_payments.length, 2)
})

test('activation is refused over a live store / Stripe subscription, for the Free plan and for sub-accounts', async () => {
  for (const sid of ['apple:1', 'google:abc', 'sub_123', 'rs:r:sub_1']) {
    const db = world(); db.tables.subscriptions.push({ user_id: U, plan_id: PRO, stripe_subscription_id: sid, status: 'active' })
    await assert.rejects(activateManualPlan(asDb(db), parseManualActivation(body()), ADMIN), (e: ManualActivationError) => e.code === 'billed_elsewhere', sid)
    assert.equal(db.tables.users[0].plan_id, null)
  }
  const db = world()
  await assert.rejects(activateManualPlan(asDb(db), parseManualActivation(body({ plan_id: FREE })), ADMIN), (e: ManualActivationError) => e.code === 'plan_required')
  db.tables.users[0].sub_account_of = ADMIN
  await assert.rejects(activateManualPlan(asDb(db), parseManualActivation(body()), ADMIN), (e: ManualActivationError) => e.code === 'sub_account')
})

test('works before migration 392 (no ledger table / payment columns)', async () => {
  const db = world(); delete (db.tables as Record<string, unknown>).manual_payments
  db.failOn = (table, op, payload) => table === 'subscriptions' && op === 'upsert' && !!payload && 'payment_method' in (payload as object)
  const r = await activateManualPlan(asDb(db), parseManualActivation(body()), ADMIN)
  assert.equal(r.payment_id, null)
  assert.equal(db.tables.users[0].plan_id, PRO)
  assert.equal(db.tables.subscriptions[0].status, 'active')
})

test('expiry reminders: 7 days and 1 day before the end, once each, re-armed by a new period end', () => {
  const end = NOW + 10 * DAY
  assert.equal(dueExpiryReminder(end, NOW, []), null)
  assert.equal(dueExpiryReminder(end, end - 7 * DAY, []), '7d')
  assert.equal(dueExpiryReminder(end, end - 6 * DAY, [reminderTag('7d', end)]), null)
  assert.equal(dueExpiryReminder(end, end - DAY, [reminderTag('7d', end)]), '1d')
  assert.equal(dueExpiryReminder(end, end - DAY, [reminderTag('7d', end), reminderTag('1d', end)]), null)
  assert.equal(dueExpiryReminder(end, end - 2 * DAY, [reminderTag('1d', end)]), null, 'no 7d after the 1d')
  assert.equal(dueExpiryReminder(end, end + 1, []), null, 'ended')
  const renewed = end + 30 * DAY
  assert.equal(dueExpiryReminder(renewed, renewed - 5 * DAY, [reminderTag('7d', end), reminderTag('1d', end)]), '7d')
  // Activated with only 3 days left → the 7-day reminder is sent once, then the 1-day one.
  assert.equal(dueExpiryReminder(NOW + 3 * DAY, NOW, []), '7d')
})
