import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth'
import { managedByOwner } from '@/lib/middleware'
import { resolvePlanLimits } from '@/lib/plan-limits'
import {
  BillingError, BillingCycle, LIVE_SUB_STATUSES, cancelAtPeriodEnd, createCheckoutSession, createPortalSession,
  createResellerCheckoutSession, getResellerBilling, isAppleSubscriptionId, isGoogleSubscriptionId, resellerPlansForDisplay,
} from '@/lib/stripe'
import { isOwnKeysSubscriptionId } from '@/lib/reseller-stripe'
import { googlePlayConfigured } from '@/lib/store-iap/google-play-api'
import { checkoutGate, isAndroidBillingLive, isWebCheckoutEnabled, requestLang, supportWhatsAppNumbers } from '@/lib/billing/web-checkout'
import { APP_STORE_URL, PLAY_STORE_URL } from '@/lib/app-stores'

/**
 * Who bills the current subscription (drives what the billing page offers).
 * 'reseller' = the reseller's own Stripe account (own keys, 'rs:' ids).
 */
type Provider = 'stripe' | 'stripe_connect' | 'reseller' | 'apple' | 'google' | 'manual'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // GET is readable by team members; buying / managing billing (POST) is
  // owner-only.
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const isMember = !!user.actualUserId

  // Sub-accounts (client accounts created by an owner) have no plan of their
  // own while the owner's plan includes sub-accounts: that plan and the limits
  // the owner set apply. Otherwise they are ordinary accounts.
  let isSubAccount: boolean
  try {
    isSubAccount = !!(await managedByOwner(user.userId))
  } catch (e) {
    console.error('[billing] account lookup failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not load billing', code: 'load_failed' })
  }

  if (req.method === 'GET') {
    if (isSubAccount) {
      return res.status(200).json({ plans: [], subscription: null, isResellerBilling: false, sub_account: true, is_member: isMember })
    }

    const { data: userRecord, error: userErr } = await db
      .from('users')
      .select('plan_id, plan_expires_at, trial_ends_at, referred_by, stripe_customer_id')
      .eq('id', user.userId)
      .single()
    if (userErr) {
      console.error('[billing] user lookup failed:', userErr.message)
      return res.status(500).json({ error: 'Could not load billing', code: 'load_failed' })
    }

    // ── Current subscription ───────────────────────────
    // Live = active / trialing / past_due (a past_due card can still be
    // updated through Manage billing). Gift / admin rows have no
    // stripe_subscription_id and count while their period has not ended.
    const { data: rows, error: subErr } = await db
      .from('subscriptions')
      .select('*, plans(*)')
      .eq('user_id', user.userId)
      .in('status', [...LIVE_SUB_STATUSES])
      .order('created_at', { ascending: false })
      .limit(1)
    if (subErr) console.error('[billing] subscription lookup failed:', subErr.message)
    let liveSub: Record<string, any> | null = rows?.[0] || null
    if (liveSub && !liveSub.stripe_subscription_id && liveSub.current_period_end && new Date(liveSub.current_period_end) < new Date()) {
      liveSub = null // an ended gift / admin period
    }

    const rb = await getResellerBilling(db, user.userId)

    let effectiveSubscription: Record<string, any> | null = null
    let provider: Provider | null = null
    if (liveSub) {
      const sid = liveSub.stripe_subscription_id as string | null
      provider = !sid ? 'manual'
        : isAppleSubscriptionId(sid) ? 'apple'
        : isGoogleSubscriptionId(sid) ? 'google'
        : isOwnKeysSubscriptionId(sid) ? 'reseller'
        : liveSub.stripe_account_id || rb?.mode === 'connect' ? 'stripe_connect'
        : 'stripe'
      effectiveSubscription = { ...liveSub, provider }
    } else if (userRecord?.plan_id) {
      // Plan set on the user without a subscription row (admin-assigned).
      const isExpired = userRecord.plan_expires_at && new Date(userRecord.plan_expires_at) < new Date()
      if (!isExpired) {
        const { data: plan } = await db.from('plans').select('*').eq('id', userRecord.plan_id).maybeSingle()
        if (plan) {
          provider = 'manual'
          effectiveSubscription = {
            id: 'manual',
            user_id: user.userId,
            plan_id: userRecord.plan_id,
            status: 'active',
            billing_cycle: null,
            current_period_start: null,
            // No expiry = no end date (never a made-up "renews on" date).
            current_period_end: userRecord.plan_expires_at || null,
            cancel_at_period_end: false,
            stripe_subscription_id: null,
            plans: plan,
            provider,
          }
        }
      }
    }

    // ── Plans ──────────────────────────────────────────
    let plans: Record<string, unknown>[] = []
    if (rb) {
      plans = resellerPlansForDisplay(rb)
    } else {
      const { data: defaultPlans } = await db.from('plans').select('*').eq('is_active', true).order('sort_order')
      plans = defaultPlans || []

      // Auto-sync Stripe if needed — only an admin's own request can trigger the (admin-only) sync.
      const needsSync = plans.some(p => Number(p.price_monthly) > 0 && !p.stripe_price_id_monthly)
      if (needsSync && process.env.STRIPE_SECRET_KEY && user.role === 'admin' && !isMember) {
        try {
          await fetch(`${process.env.NEXT_PUBLIC_APP_URL}/api/admin/sync-stripe`, {
            method: 'POST',
            headers: {
              'Authorization': req.headers.authorization || '',
              'Cookie': req.headers.cookie || '',
              'Content-Type': 'application/json',
            },
          })
          const { data: synced } = await db.from('plans').select('*').eq('is_active', true).order('sort_order')
          if (synced) plans = synced
        } catch {}
      }
    }

    // Website checkout switch (Admin → Settings → Billing). Resellers billing with their
    // own Stripe keys keep their checkout; everyone else sees "How to upgrade".
    const webCheckout = await isWebCheckoutEnabled()
    const canCheckout = !checkoutGate({ enabled: webCheckout, resellerMode: rb?.mode || null })
    // Limits as they are enforced (what 0 means is decided on the server).
    let shown = effectiveSubscription as Record<string, any> | null
    // A reseller's customer sees the name their provider gave the plan.
    const sold = shown?.plans && rb?.plans.find(p => p.custom_name && p.base_plan_id === (shown!.plans.id || shown!.plan_id))
    if (shown && sold) shown = { ...shown, plans: { ...shown.plans, name: sold.custom_name } }
    const [supportNumbers, androidBilling] = await Promise.all([supportWhatsAppNumbers(), isAndroidBillingLive().then(live => live && googlePlayConfigured())])
    return res.status(200).json({
      plans: plans.map(resolvePlanLimits),
      subscription: shown?.plans ? { ...shown, plans: resolvePlanLimits(shown.plans) } : shown,
      isResellerBilling: !!rb,
      reseller_billing_mode: rb?.mode || null,
      is_member: isMember,
      web_checkout_enabled: canCheckout,
      upgrade_channels: {
        support_whatsapp: supportNumbers[0] || null,
        support_whatsapp_numbers: supportNumbers,
        // Plans can be bought in the Android app only once Google Play billing is set up and that app version is public.
        android_billing: androidBilling,
        app_store_url: APP_STORE_URL,
        play_store_url: PLAY_STORE_URL,
      },
    })
  }

  if (req.method === 'POST') {
    if (isMember) return res.status(403).json({ error: 'Only the account owner can manage billing', code: 'member_forbidden' })
    if (isSubAccount) return res.status(403).json({ error: 'Your plan is managed by your account provider', code: 'sub_account_billing' })

    const { action, plan_id, reseller_plan_id } = req.body || {}
    const billing_cycle: BillingCycle = req.body?.billing_cycle === 'yearly' ? 'yearly' : 'monthly'
    const appUrl = process.env.NEXT_PUBLIC_APP_URL
    const successUrl = `${appUrl}/dashboard/billing?success=1`
    const cancelUrl = `${appUrl}/dashboard/billing?cancelled=1`

    try {
      if (action === 'checkout') {
        // Customers of an approved reseller buy the reseller's plans (price
        // and who charges are decided server-side, see lib/stripe.ts).
        const rb = await getResellerBilling(db, user.userId)
        // Website checkout switch: closed unless the reseller bills with their own Stripe keys.
        const gate = checkoutGate({ enabled: await isWebCheckoutEnabled(), resellerMode: rb?.mode || null }, requestLang(req))
        if (gate) return res.status(gate.status).json(gate.body)
        if (rb) {
          const rPlan = rb.plans.find(p => (typeof reseller_plan_id === 'string' && p.id === reseller_plan_id) ||
            (!reseller_plan_id && typeof plan_id === 'string' && p.base_plan_id === plan_id))
          if (!rPlan) return res.status(404).json({ error: 'Plan not found', code: 'plan_not_found' })
          const session = await createResellerCheckoutSession({
            userId: user.userId, email: user.email,
            resellerPlanId: rPlan.id, billingCycle: billing_cycle,
            successUrl, cancelUrl,
          })
          return res.status(200).json({ url: session.url })
        }

        // Platform checkout: the price is chosen server-side from plan + cycle
        // (any client-sent price_id is ignored).
        if (typeof plan_id !== 'string' || !plan_id) return res.status(400).json({ error: 'plan_id required', code: 'invalid_input' })
        const session = await createCheckoutSession({
          userId: user.userId, email: user.email,
          planId: plan_id,
          billingCycle: billing_cycle,
          successUrl, cancelUrl,
        })
        return res.status(200).json({ url: session.url })
      }

      if (action === 'portal') {
        const session = await createPortalSession({ userId: user.userId, returnUrl: `${appUrl}/dashboard/billing` })
        return res.status(200).json({ url: session.url })
      }

      if (action === 'cancel') {
        const r = await cancelAtPeriodEnd({ userId: user.userId })
        return res.status(200).json({ success: true, ...r })
      }

      return res.status(400).json({ error: 'Unknown action', code: 'invalid_input' })
    } catch (err: unknown) {
      if (err instanceof BillingError) return res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra || {}) })
      console.error('[billing] checkout/portal error:', (err as Error)?.message)
      return res.status(500).json({ error: 'Payment provider error. Please try again later.', code: 'payment_provider_error' })
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
