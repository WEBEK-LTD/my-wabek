// Events from a reseller's OWN Stripe account (own API keys), delivered to
// /api/reseller/stripe-webhook/<token>. Server-side only.
//
//   checkout.session.completed                   → activate subscription + plan
//   customer.subscription.created / updated /
//     deleted (/ paused / resumed)               → status / period / cancel changes
//   invoice.payment_succeeded                    → renewal: extend the plan
//   invoice.payment_failed                       → sync (past_due) + notify the
//                                                  customer and the reseller
//
// Trust model: the event is signed with THIS reseller's webhook secret, the
// subscription is re-read with THIS reseller's key, the metadata must name
// this reseller, the user must be this reseller's customer, and the plan must
// be one the reseller sells. The reseller controls that Stripe account, so a
// NEW subscription only grants a plan after resellerGrantProblem (lib/stripe):
// reseller approved + active + plan with reselling, active (or a trial of at
// most 30 days), the USD price of this reseller plan, at least its price.
// No platform fee and no reseller earning are
// recorded (the money is already on the reseller's account).
// Subscriptions are stored as 'rs:<resellerId>:<sub_id>'.
import Stripe from 'stripe'
import { supabaseAdmin } from './supabase'
import { applySubscriptionState, fromMinorUnits, mapStripeStatus, resellerGrantProblem, type BillingCycle } from './stripe'
import { OWN_STRIPE_EVENTS, ownKeysSubscriptionId, saveCustomerMapping } from './reseller-stripe'
import { insertCodedNotification } from './notification-codes'

type DB = ReturnType<typeof supabaseAdmin>

export const OWN_HANDLED_EVENTS = new Set<string>([
  ...OWN_STRIPE_EVENTS,
  'customer.subscription.paused',
  'customer.subscription.resumed',
])

/** Verifies the Stripe-Signature header against the reseller's webhook secret. Null = invalid. */
export function verifyOwnStripeEvent(raw: Buffer | string, signature: unknown, webhookSecret: string): Stripe.Event | null {
  if (typeof signature !== 'string' || !signature || !webhookSecret) return null
  try {
    return Stripe.webhooks.constructEvent(raw, signature, webhookSecret)
  } catch {
    return null
  }
}

export interface OwnEventDeps {
  notify: typeof insertCodedNotification
}

const defaultDeps: OwnEventDeps = { notify: insertCodedNotification }

interface Ctx { userId: string; planId: string; resellerId: string }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Validates the metadata against the DB. Null (logged) when anything does not line up. */
async function resolveContext(db: DB, resellerId: string, meta: Stripe.Metadata | null | undefined, eventId: string, requireActivePlan: boolean): Promise<Ctx | null> {
  const userId = meta?.wabek_user_id || ''
  const planId = meta?.wabek_plan_id || ''
  const metaReseller = meta?.reseller_id || ''
  if (!UUID_RE.test(userId) || !UUID_RE.test(planId) || metaReseller !== resellerId) {
    console.warn(`[own-stripe-webhook] ${eventId}: missing or foreign metadata`)
    return null
  }
  const { data: user } = await db.from('users').select('id, referred_by').eq('id', userId).maybeSingle()
  if (!user) {
    console.warn(`[own-stripe-webhook] ${eventId}: unknown user`)
    return null
  }
  if (user.referred_by !== resellerId) {
    const { data: referral } = await db.from('reseller_referrals').select('id')
      .eq('reseller_id', resellerId).eq('referred_user_id', userId).maybeSingle()
    if (!referral) {
      console.warn(`[own-stripe-webhook] ${eventId}: user is not a customer of this reseller`)
      return null
    }
  }
  let q = db.from('reseller_plans').select('id').eq('reseller_id', resellerId).eq('base_plan_id', planId)
  if (requireActivePlan) q = q.eq('is_active', true)
  const { data: rplans } = await q.limit(1)
  if (!rplans?.length) {
    console.warn(`[own-stripe-webhook] ${eventId}: plan not offered by this reseller`)
    return null
  }
  return { userId, planId, resellerId }
}

function cycleOf(sub: Stripe.Subscription): BillingCycle {
  const interval = sub.items?.data?.[0]?.price?.recurring?.interval
  if (interval === 'year') return 'yearly'
  if (interval === 'month') return 'monthly'
  return sub.metadata?.cycle === 'yearly' ? 'yearly' : 'monthly'
}

async function retrieveSub(stripe: Stripe, id: string): Promise<Stripe.Subscription | null> {
  try {
    return await stripe.subscriptions.retrieve(id, { expand: ['items.data.price'] })
  } catch (e) {
    if ((e as { code?: string })?.code === 'resource_missing') return null
    throw e
  }
}

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === 'string' ? v : v?.id || null)

/** Syncs the subscription; false when it may not grant the plan (logged, nothing written). */
async function sync(db: DB, sub: Stripe.Subscription, ctx: Ctx): Promise<boolean> {
  const storedSubId = ownKeysSubscriptionId(ctx.resellerId, sub.id)
  const problem = await resellerGrantProblem(db, { resellerId: ctx.resellerId, planId: ctx.planId, storedSubId, sub })
  if (problem) {
    console.warn(`[own-stripe-webhook] subscription ${sub.id} of reseller ${ctx.resellerId} not granted: ${problem}`)
    return false
  }
  await applySubscriptionState(db, {
    userId: ctx.userId,
    planId: ctx.planId,
    sub: {
      id: storedSubId,
      current_period_start: sub.current_period_start,
      current_period_end: sub.current_period_end,
      cancel_at_period_end: sub.cancel_at_period_end,
    },
    status: mapStripeStatus(sub.status),
    cycle: cycleOf(sub),
    // Not a Connect account: clears a value left by an earlier Connect subscription.
    stripeAccountId: null,
  })
  return true
}

export type OwnEventOutcome = 'processed' | 'ignored'

/**
 * Applies one verified event from the reseller's own account. Deterministic
 * mismatches are logged and acknowledged ('ignored'); transient errors throw
 * (the caller releases the idempotency claim so Stripe retries).
 */
export async function processOwnStripeEvent(
  db: DB,
  stripe: Stripe,
  event: Stripe.Event,
  resellerId: string,
  deps: OwnEventDeps = defaultDeps,
): Promise<OwnEventOutcome> {
  if (!OWN_HANDLED_EVENTS.has(event.type)) return 'ignored'

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session
      if (session.mode !== 'subscription' || !session.subscription) return 'ignored'
      if (session.payment_status === 'unpaid') return 'ignored'
      const sub = await retrieveSub(stripe, idOf(session.subscription)!)
      if (!sub) return 'ignored'
      const ctx = await resolveContext(db, resellerId, { ...(sub.metadata || {}), ...(session.metadata || {}) }, event.id, true)
      if (!ctx) return 'ignored'
      if (!(await sync(db, sub, ctx))) return 'ignored'
      const customer = idOf(session.customer as string | { id: string } | null)
      if (customer) await saveCustomerMapping(db, resellerId, ctx.userId, customer)
      return 'processed'
    }

    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed': {
      const evSub = event.data.object as Stripe.Subscription
      // Re-read with the reseller's key (out-of-order payloads); a deleted
      // subscription may be gone → use the signed payload.
      const sub = (await retrieveSub(stripe, evSub.id)) || evSub
      const ctx = await resolveContext(db, resellerId, sub.metadata, event.id, false)
      if (!ctx) return 'ignored'
      return (await sync(db, sub, ctx)) ? 'processed' : 'ignored'
    }

    case 'invoice.payment_succeeded':
    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice
      const subId = idOf(invoice.subscription as string | { id: string } | null)
      if (!subId) return 'ignored' // one-off invoice
      const sub = await retrieveSub(stripe, subId)
      if (!sub) return 'ignored'
      const ctx = await resolveContext(db, resellerId, sub.metadata, event.id, false)
      if (!ctx) return 'ignored'
      // Renewal: the re-read subscription carries the new period end.
      if (!(await sync(db, sub, ctx))) return 'ignored'
      if (event.type === 'invoice.payment_failed') await notifyPaymentFailed(db, ctx, invoice, deps)
      return 'processed'
    }
  }
  return 'ignored'
}

async function notifyPaymentFailed(db: DB, ctx: Ctx, invoice: Stripe.Invoice, deps: OwnEventDeps): Promise<void> {
  const amount = `${fromMinorUnits(invoice.amount_due || 0, invoice.currency || 'usd').toFixed(2)} ${String(invoice.currency || '').toUpperCase()}`.trim()
  const { data: u } = await db.from('users').select('name, email').eq('id', ctx.userId).maybeSingle()
  const client = String(u?.name || u?.email || '').slice(0, 120)
  await deps.notify({
    userId: ctx.userId,
    type: 'warning',
    code: 'payment_failed',
    params: { amount },
    title: 'Payment failed',
    body: `We could not collect your subscription payment (${amount}). Update your card in Billing to keep your plan.`,
    link: '/dashboard/billing',
  })
  await deps.notify({
    userId: ctx.resellerId,
    type: 'warning',
    code: 'reseller_client_payment_failed',
    params: { client, amount },
    title: 'A client payment failed',
    body: `The subscription payment of ${client} (${amount}) failed on your Stripe account.`,
    link: '/dashboard/reseller?tab=referrals',
  })
}
