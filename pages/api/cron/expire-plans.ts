import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCron } from '@/lib/security'
import { fetchSubscriptionState, LIVE_SUB_STATUSES } from '@/lib/stripe'
import { sendManualExpiryReminders } from '@/lib/billing/manual-reminders'
import { refreshGoogleSubscription } from '@/lib/store-iap/google-iap'
import { googlePlayConfigured } from '@/lib/store-iap/google-play-api'

// Run daily via Netlify scheduled function (netlify/functions/scheduled-cron.mts).
// Auth: header `x-cron-secret: <CRON_SECRET>` only.

const GRACE_MS = 3 * 24 * 60 * 60 * 1000 // Stripe-billed users keep access 3 days past expiry
const MAX_STRIPE_CHECKS = 50
const PAGE = 1000    // rows PostgREST returns at most
const ID_BATCH = 200 // ids per filter (they travel in the URL)

const batches = <T>(rows: T[]): T[][] => Array.from({ length: Math.ceil(rows.length / ID_BATCH) }, (_, i) => rows.slice(i * ID_BATCH, (i + 1) * ID_BATCH))

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return

  const db = supabaseAdmin()
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()

  // ── Monthly AI counter reset (independent of plan expiry) ──────────────────
  let aiCountersReset = false
  try {
    const monthKey = now.slice(0, 7) // YYYY-MM
    const { data: marker } = await db.from('system_settings').select('value').eq('key', 'ai_counter_reset_month').maybeSingle()
    // No marker yet (first run after deploy): keep the old "reset on the 1st" rule.
    const shouldReset = marker ? marker.value !== monthKey : new Date(nowMs).getUTCDate() === 1
    if (shouldReset) {
      const { error } = await db.from('ai_settings').update({ replies_this_month: 0 }).neq('replies_this_month', 0)
      if (error) console.error('[expire-plans] AI counter reset failed:', error.message)
      else aiCountersReset = true
    }
    if (!marker || aiCountersReset) {
      await db.from('system_settings').upsert({ key: 'ai_counter_reset_month', value: monthKey }, { onConflict: 'key' })
    }
  } catch (e) {
    console.error('[expire-plans] AI counter reset error:', (e as Error)?.message)
  }

  // ── Manual plans: expiry reminders 7 days / 1 day before the end ───────────
  let reminders: Record<string, unknown> = {}
  try {
    reminders = await sendManualExpiryReminders(db, nowMs)
  } catch (e) {
    console.error('[expire-plans] manual reminders failed:', (e as Error)?.message)
  }

  // ── Plan expiry ─────────────────────────────────────────────────────────────
  const expired: { id: string; plan_id: string; plan_expires_at: string; referred_by: string | null }[] = []
  for (let last = ''; ;) {
    let q = db.from('users')
      .select('id, plan_id, plan_expires_at, referred_by')
      .not('plan_id', 'is', null)
      .not('plan_expires_at', 'is', null)
      .lt('plan_expires_at', now)
      .order('id').limit(PAGE)
    if (last) q = q.gt('id', last)
    const { data, error } = await q
    if (error) {
      console.error('[expire-plans] query failed:', error.message)
      return res.status(500).json({ error: 'Query failed' })
    }
    expired.push(...(data || []))
    if (!data || data.length < PAGE) break
    last = data[data.length - 1].id
  }

  if (!expired.length) {
    return res.status(200).json({ expired: 0, kept: 0, ai_counters_reset: aiCountersReset, manual_reminders: reminders })
  }

  // Who pays (Stripe / App Store / Google Play). Unknown = nobody is downgraded in
  // this run: an unanswered query must not make a paying customer look like a gift.
  const stripeSubByUser = new Map<string, { stripe_subscription_id: string; status: string }>()
  for (const part of batches(expired)) {
    const { data: subs, error } = await db.from('subscriptions')
      .select('user_id, stripe_subscription_id, status')
      .in('user_id', part.map(u => u.id))
      .not('stripe_subscription_id', 'is', null)
      .in('status', [...LIVE_SUB_STATUSES])
    if (error) {
      console.error('[expire-plans] subscriptions query failed, nobody changed:', error.message)
      return res.status(500).json({ error: 'Query failed' })
    }
    for (const s of subs || []) stripeSubByUser.set(s.user_id, s as { stripe_subscription_id: string; status: string })
  }

  const toExpire: string[] = []
  let kept = 0
  let extended = 0
  let stripeChecks = 0

  for (const u of expired) {
    const sub = stripeSubByUser.get(u.id)
    if (!sub) { toExpire.push(u.id); continue }

    // Stripe-billed: grace period first (renewal webhooks can lag).
    if (nowMs - new Date(u.plan_expires_at as string).getTime() < GRACE_MS) { kept++; continue }

    // Google Play: re-read the purchase (renewal notifications can be missed).
    if (sub.stripe_subscription_id.startsWith('google:')) {
      if (!(await googlePlayConfigured()) || stripeChecks >= MAX_STRIPE_CHECKS) { kept++; continue }
      stripeChecks++
      try {
        const r = await refreshGoogleSubscription(db, sub.stripe_subscription_id)
        const st = r?.state.status
        if (st === 'active' || st === 'trialing' || st === 'past_due') { extended++; continue }
        // Applied as paused / cancelled (plan already removed), or no token on record.
        if (!r) toExpire.push(u.id)
        continue
      } catch (e) {
        console.error('[expire-plans] Google Play check failed:', (e as Error)?.message)
        kept++
        continue
      }
    }

    // Past grace: ask Stripe for the truth before removing a paying customer's plan.
    if (!process.env.STRIPE_SECRET_KEY || stripeChecks >= MAX_STRIPE_CHECKS) { kept++; continue }
    stripeChecks++
    try {
      let state = await fetchSubscriptionState(sub.stripe_subscription_id)
      if (!state && u.referred_by) {
        // Subscription may live on a reseller's Connect account.
        const { data: rp, error: rpErr } = await db.from('reseller_profiles').select('stripe_connect_account_id').eq('user_id', u.referred_by).maybeSingle()
        if (rpErr) throw rpErr // unknown, not "no such account": kept
        if (rp?.stripe_connect_account_id) state = await fetchSubscriptionState(sub.stripe_subscription_id, rp.stripe_connect_account_id)
      }
      if (state && (state.status === 'active' || state.status === 'trialing')) {
        const periodEnd = new Date(state.current_period_end * 1000).toISOString()
        await db.from('users').update({ plan_expires_at: periodEnd }).eq('id', u.id)
        await db.from('subscriptions').update({ status: state.status, current_period_end: periodEnd })
          .eq('stripe_subscription_id', sub.stripe_subscription_id)
        extended++
        continue
      }
      // Not found anywhere, or past_due/unpaid/canceled beyond the grace period.
      toExpire.push(u.id)
      if (!state || state.status === 'canceled' || state.status === 'incomplete_expired') {
        await db.from('subscriptions').update({ status: 'cancelled' }).eq('stripe_subscription_id', sub.stripe_subscription_id)
      }
    } catch (e) {
      // Stripe unreachable: never strip a paying customer on a transient error.
      console.error('[expire-plans] Stripe check failed:', (e as Error)?.message)
      kept++
    }
  }

  let downgraded = 0
  for (const part of batches(toExpire)) {
    // Only while the plan is still over: a renewal may have arrived during this run.
    const { data: done, error: uErr } = await db.from('users').update({ plan_id: null, plan_expires_at: null })
      .in('id', part).lt('plan_expires_at', now).select('id')
    if (uErr) {
      console.error('[expire-plans] downgrade failed:', uErr.message)
      continue
    }
    if (!done?.length) continue
    downgraded += done.length
    // Non-Stripe (gift/admin/trial) rows: mark cancelled. Stripe rows keep their
    // Stripe-derived status so a later successful payment restores the plan.
    const { error: sErr } = await db.from('subscriptions').update({ status: 'cancelled' })
      .in('user_id', done.map(u => u.id)).eq('status', 'active').is('stripe_subscription_id', null)
    if (sErr) console.error('[expire-plans] subscription update failed:', sErr.message)
  }

  return res.status(200).json({
    expired: downgraded,
    kept,
    extended,
    ai_counters_reset: aiCountersReset,
    manual_reminders: reminders,
  })
}
