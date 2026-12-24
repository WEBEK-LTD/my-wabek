// Manual plan activation (support flow): the customer paid WABEK support by
// bank transfer / InstaPay / Vodafone Cash / cash / other, and an admin
// activates the paid plan from Admin → Users → (user) → "Activate paid plan".
//
// One action does everything the rest of the platform reads:
//   - users.plan_id / plan_expires_at (plan limits, the billing page);
//   - the subscriptions row (source manual = stripe_subscription_id NULL,
//     billing_cycle, period, payment_method) — Admin → Subscriptions and the
//     MRR summary;
//   - a manual_payments ledger row (amount, currency, method, reference, note,
//     who) — migration 392;
//   - an audit entry (logAction 'admin_manual_activation').
// Expiry reminders (7 days and 1 day before the period ends) are sent by the
// daily cron (lib/billing/manual-reminders.ts).
import type { SupabaseClient } from '@supabase/supabase-js'
import { LIVE_SUB_STATUSES, upsertSubscriptionRow } from '../stripe'
import { planCodeOf } from '@/lib/plan-codes'

type DB = SupabaseClient

export const MANUAL_METHODS = ['bank_transfer', 'instapay', 'vodafone_cash', 'cash', 'other'] as const
export type ManualMethod = (typeof MANUAL_METHODS)[number]

export interface ManualActivationInput {
  user_id: string
  plan_id: string
  billing_cycle: 'monthly' | 'yearly'
  period_end: string
  amount: number | null
  currency: string | null
  method: ManualMethod
  reference: string | null
  note: string | null
}

export class ManualActivationError extends Error {
  constructor(message: string, public status = 400, public code = 'invalid_input') { super(message) }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

/** Validate + normalise the admin form. Throws ManualActivationError. */
export function parseManualActivation(body: unknown, now = Date.now()): ManualActivationInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const userId = String(b.user_id || '')
  const planId = String(b.plan_id || '')
  if (!UUID_RE.test(userId)) throw new ManualActivationError('user_id required')
  if (!UUID_RE.test(planId)) throw new ManualActivationError('Choose a paid plan', 400, 'plan_required')
  const cycle = b.billing_cycle === 'yearly' ? 'yearly' : b.billing_cycle === 'monthly' ? 'monthly' : null
  if (!cycle) throw new ManualActivationError('Choose monthly or yearly', 400, 'cycle_required')
  const end = new Date(String(b.period_end || ''))
  if (isNaN(end.getTime())) throw new ManualActivationError('Choose when the paid period ends', 400, 'period_end_required')
  if (end.getTime() <= now) throw new ManualActivationError('The period end must be in the future', 400, 'period_end_past')
  if (end.getTime() > now + 3 * 366 * 86_400_000) throw new ManualActivationError('The period end is too far in the future', 400, 'period_end_too_far')
  const method = String(b.method || '') as ManualMethod
  if (!(MANUAL_METHODS as readonly string[]).includes(method)) throw new ManualActivationError('Choose the payment method', 400, 'method_required')

  let amount: number | null = null
  if (b.amount !== undefined && b.amount !== null && b.amount !== '') {
    amount = Number(b.amount)
    if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) throw new ManualActivationError('Invalid amount', 400, 'invalid_amount')
    amount = Math.round(amount * 100) / 100
  }
  let currency = str(b.currency, 10)?.toUpperCase() || null
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw new ManualActivationError('Invalid currency', 400, 'invalid_currency')
  if (amount !== null && !currency) currency = 'USD'
  if (amount === null) currency = null

  return {
    user_id: userId.toLowerCase(), plan_id: planId.toLowerCase(), billing_cycle: cycle,
    period_end: end.toISOString(), amount, currency, method,
    reference: str(b.reference, 200), note: str(b.note, 1000),
  }
}

/** Default period end for a cycle starting now (1 month / 1 year). */
export function defaultPeriodEnd(cycle: 'monthly' | 'yearly', from = new Date()): string {
  const d = new Date(from)
  if (cycle === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1)
  else d.setUTCMonth(d.getUTCMonth() + 1)
  return d.toISOString()
}

export async function activateManualPlan(db: DB, input: ManualActivationInput, adminId: string): Promise<{ payment_id: string | null; plan_name: string }> {
  const [{ data: user, error: userErr }, { data: plan, error: planErr }, { data: live, error: liveErr }] = await Promise.all([
    db.from('users').select('id, sub_account_of').eq('id', input.user_id).maybeSingle(),
    db.from('plans').select('*').eq('id', input.plan_id).maybeSingle(),
    db.from('subscriptions').select('stripe_subscription_id, status')
      .eq('user_id', input.user_id).not('stripe_subscription_id', 'is', null).in('status', [...LIVE_SUB_STATUSES]).limit(1),
  ])
  const failed = userErr || planErr || liveErr
  if (failed) throw new Error(`read failed: ${failed.message}`)
  if (!user) throw new ManualActivationError('User not found', 404, 'not_found')
  if (!plan) throw new ManualActivationError('Plan not found', 400, 'plan_not_found')
  if (!(Number((plan as { price_monthly?: number }).price_monthly) > 0) && planCodeOf(plan) === 'free') {
    throw new ManualActivationError('Choose a paid plan', 400, 'plan_required')
  }
  if ((user as { sub_account_of?: string | null }).sub_account_of) {
    throw new ManualActivationError('This is a sub-account: its plan comes from the owning account.', 409, 'sub_account')
  }
  const sid = String((live || [])[0]?.stripe_subscription_id || '')
  if (sid) {
    const where = sid.startsWith('apple:') ? 'the App Store' : sid.startsWith('google:') ? 'Google Play' : sid.startsWith('rs:') ? 'the reseller’s Stripe account' : 'Stripe'
    throw new ManualActivationError(`This user has a live subscription billed through ${where}. It must end (or be cancelled there) before a manual plan is activated.`, 409, 'billed_elsewhere')
  }

  const now = new Date().toISOString()
  // 1. Ledger (tolerates migration 392 not being applied: activation still works).
  let paymentId: string | null = null
  const { data: pay, error: payErr } = await db.from('manual_payments').insert({
    user_id: input.user_id, plan_id: input.plan_id, billing_cycle: input.billing_cycle,
    period_start: now, period_end: input.period_end,
    amount: input.amount, currency: input.currency, method: input.method,
    reference: input.reference, note: input.note, created_by: adminId,
  }).select('id').single()
  if (payErr) console.error('[manual-activation] ledger insert failed:', payErr.message)
  else paymentId = (pay as { id: string }).id

  // 2. The user's plan.
  const { error: uErr } = await db.from('users')
    .update({ plan_id: input.plan_id, plan_expires_at: input.period_end, updated_at: now }).eq('id', input.user_id)
  if (uErr) throw new Error(`users update failed: ${uErr.message}`)

  // 3. The subscriptions row (source manual).
  const row = {
    user_id: input.user_id, plan_id: input.plan_id, stripe_subscription_id: null, status: 'active',
    billing_cycle: input.billing_cycle, current_period_start: now, current_period_end: input.period_end,
    cancel_at_period_end: false, updated_at: now,
  }
  const extra = { manual_payment_id: paymentId, payment_method: input.method, expiry_reminders_sent: [] as string[] }
  try {
    await upsertSubscriptionRow(db, { ...row, ...extra } as Parameters<typeof upsertSubscriptionRow>[1])
  } catch (e) {
    // Before migration 392 the extra columns do not exist.
    console.warn('[manual-activation] subscriptions upsert with payment columns failed, retrying without:', (e as Error).message)
    await upsertSubscriptionRow(db, row)
  }
  return { payment_id: paymentId, plan_name: String((plan as { name: string }).name) }
}
