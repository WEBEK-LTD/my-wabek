import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { IAP_PRODUCT_IDS } from '@/lib/apple-iap'
import { APP_PACKAGE, googleManageUrl, googleProducts } from '@/lib/store-iap/products'
import { googleAccountHash } from '@/lib/store-iap/google-state'
import { googlePlayConfigured } from '@/lib/store-iap/google-play-api'
import { planCodeOf } from '@/lib/plan-codes'
import { billedByWix } from '@/lib/wix-plan'
import { isAndroidBillingLive } from '@/lib/billing/web-checkout'
import { resolvePlanLimits } from '@/lib/plan-limits'

/**
 * GET — what the app's plans screen needs on iOS and Android: store product ids,
 * the current plan and where it is billed, and the ids that tie purchases to
 * this account.
 *
 * `source` keeps the 1.1 app's values (apple / web / other / none: anything not
 * 'apple' or 'none' blocks buying); `billing_source` is the detailed one:
 * apple | google | web (Stripe / reseller) | manual (support / gift / admin) | wix | none.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()

  const [{ data: account, error }, { data: subs, error: subsErr }, { data: plans, error: plansErr }, wix] = await Promise.all([
    db.from('users').select('plan_id, plan_expires_at').eq('id', user.userId).maybeSingle(),
    db.from('subscriptions').select('plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end, billing_cycle')
      .eq('user_id', user.userId).order('created_at', { ascending: false }).limit(1),
    db.from('plans').select('*').eq('is_active', true),
    billedByWix(db, user.userId),
  ])
  if (error || subsErr || plansErr) return res.status(500).json({ error: 'Could not load the plans. Please try again.', code: 'server_error' })
  const sub = subs?.[0] || null
  const sid = String(sub?.stripe_subscription_id || '')
  const ended = !!sub && !sid && !!sub.current_period_end && new Date(sub.current_period_end) < new Date()
  const live = !!sub && ['active', 'trialing', 'past_due'].includes(sub.status) && !ended
  // Google could not charge and paused the subscription (account hold): the plan is off, but the subscription still
  // exists and comes back when the payment is fixed. The app must offer "Manage", not a second purchase.
  const held = !!sub && !wix && sub.status === 'paused' && sid.startsWith('google:')
  const billingSource = wix ? 'wix'
    : !live && !held ? 'none'
    : sid.startsWith('apple:') ? 'apple'
    : sid.startsWith('google:') ? 'google'
    : sid ? 'web' : 'manual'
  const source = billingSource === 'apple' || billingSource === 'none' ? billingSource : billingSource === 'web' ? 'web' : 'other'
  const expired = account?.plan_expires_at ? new Date(account.plan_expires_at) < new Date() : false
  const planId = held ? sub!.plan_id : !expired ? account?.plan_id : null
  const current = planId ? (plans || []).find(p => p.id === planId) || null : null

  let googleProductId: string | null = null
  if (billingSource === 'google') {
    const { data: gp } = await db.from('google_play_purchases').select('product_id')
      .eq('root_id', sid).is('superseded_by', null).order('updated_at', { ascending: false }).limit(1)
    googleProductId = (gp || [])[0]?.product_id || null
  }
  const owner = !user.actualUserId

  res.setHeader('Cache-Control', 'no-store')
  return res.status(200).json({
    product_ids: IAP_PRODUCT_IDS,
    is_owner: owner,
    account_token: owner ? user.userId : null,
    source,
    billing_source: billingSource,
    status: live || held ? sub!.status : null,
    cycle: live || held ? sub!.billing_cycle : null,
    // A plan activated by the support team or a gift just ends.
    renews: live && billingSource !== 'manual' ? !sub!.cancel_at_period_end : false,
    expires_at: account?.plan_expires_at || (held ? sub!.current_period_end : null),
    plan: current ? { id: current.id, name: current.name, code: planCodeOf(current) || null } : null,
    android: {
      // false = the app says that subscriptions are not available yet. Closed until the admin opens Google Play plans
      // for customers (Admin → Settings → Billing); an account that already pays through Play can always manage it.
      configured: await googlePlayConfigured() && (billingSource === 'google' || await isAndroidBillingLive()),
      package: APP_PACKAGE,
      products: googleProducts(),
      // obfuscatedAccountIdAndroid: one-way hash of the user id, checked on verify.
      account_id: owner ? googleAccountHash(user.userId) : null,
      current_product_id: googleProductId,
      manage_url: googleManageUrl(googleProductId),
    },
    plans: (plans || []).filter(p => ['starter', 'pro', 'business'].includes(planCodeOf(p))).map(resolvePlanLimits).map(p => ({
      key: planCodeOf(p), name: p.name,
      max_messages_month: p.max_messages_month, max_instances: p.max_instances, max_team_members: p.max_team_members,
    })),
  })
}
