import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimit, logAction, getClientIp, managedByOwner } from '@/lib/middleware'
import { upsertSubscriptionRow, LIVE_SUB_STATUSES } from '@/lib/stripe'
import { insertCodedNotification } from '@/lib/notification-codes'
import { giftOutcome, type CurrentPlan } from '@/lib/billing/gift'
import { planCodeOf } from '@/lib/plan-codes'

const redeemLimiter = rateLimit({ maxRequests: 10, windowMs: 60 * 1000 })
const MAX_REDEEMS_PER_HOUR = 5

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!redeemLimiter(req, res)) return
  // Only the account owner may change the account's plan.
  const user = await requireOwnerOrRole(req, res)
  if (!user) return

  const failed = (what: string, error: unknown) => {
    console.error(`[redeem-gift] ${what} failed:`, (error as { message?: string })?.message || error)
    return res.status(500).json({ error: 'Could not redeem gift code', code: 'server_error' })
  }

  // A sub-account's plan comes from its owner.
  try {
    if (await managedByOwner(user.userId)) {
      return res.status(403).json({ error: 'Your plan is managed by your account provider', code: 'sub_account_billing' })
    }
  } catch (e) { return failed('account lookup', e) }

  const raw = req.body?.code
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 64) return res.status(400).json({ error: 'Gift code required', code: 'gift_code_required' })
  const code = raw.toUpperCase().trim()

  const db = supabaseAdmin()

  // Abuse guard: no more than N redemptions per user per hour.
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { count: recent } = await db.from('gift_invites')
    .select('id', { count: 'exact', head: true })
    .eq('used_by', user.userId).gte('used_at', since)
  if ((recent || 0) >= MAX_REDEEMS_PER_HOUR) {
    return res.status(429).json({ error: 'Too many gift codes redeemed recently. Please try again later.', code: 'rate_limited' })
  }

  // A gift must never replace a live paid Stripe subscription.
  const { data: liveSub, error: liveErr } = await db.from('subscriptions')
    .select('id').eq('user_id', user.userId)
    .not('stripe_subscription_id', 'is', null)
    .in('status', [...LIVE_SUB_STATUSES])
    .limit(1).maybeSingle()
  if (liveErr) return failed('subscription lookup', liveErr)
  if (liveSub) {
    return res.status(409).json({ error: 'You already have an active paid subscription. Gift codes can be redeemed once it ends.', code: 'gift_active_sub' })
  }

  const { data: gift, error: giftErr } = await db.from('gift_invites')
    .select('id, plan_id, duration_days, expires_at, is_used, plan:plan_id(id, name, is_active)')
    .eq('code', code)
    .maybeSingle()

  if (giftErr) return failed('code lookup', giftErr)
  if (!gift || gift.is_used) return res.status(404).json({ error: 'Invalid or already used gift code', code: 'gift_invalid' })
  if (gift.expires_at && new Date(gift.expires_at) < new Date()) return res.status(410).json({ error: 'This gift code has expired', code: 'gift_expired' })
  const plan = gift.plan as unknown as { id: string; name: string; is_active: boolean } | null
  if (!plan) return res.status(404).json({ error: 'Invalid or already used gift code', code: 'gift_invalid' })

  const durationDays = Math.min(Math.max(parseInt(String(gift.duration_days), 10) || 0, 1), 365)

  // What the account has now, and what the gift would do to it. Asked before the
  // code is used up.
  const { data: me, error: meErr } = await db.from('users').select('plan_id, plan_expires_at').eq('id', user.userId).single()
  if (meErr) return failed('plan lookup', meErr)
  let current: CurrentPlan | null = null
  if (me.plan_id) {
    const { data: mine, error: mineErr } = await db.from('plans').select('*').eq('id', me.plan_id).maybeSingle()
    if (mineErr) return failed('plan lookup', mineErr)
    if (mine) current = { id: mine.id, name: mine.name, free: planCodeOf(mine) === 'free', expires_at: me.plan_expires_at }
  }
  const outcome = giftOutcome(current, { plan_id: gift.plan_id, days: durationDays })
  if (outcome.kind === 'permanent') {
    return res.status(409).json({ error: `You already have ${plan.name} without an end date, so this code would add nothing. It has not been used.`, code: 'gift_plan_permanent', plan: plan.name })
  }
  if (outcome.kind === 'replace' && req.body?.confirm !== true) {
    return res.status(409).json({
      error: `This gift replaces your current plan (${outcome.current.name}). Confirm to continue.`, code: 'gift_replaces_plan',
      current_plan: outcome.current.name, current_until: outcome.current.expires_at,
      plan: plan.name, until: outcome.until, duration_days: durationDays,
    })
  }
  const expiresAt = outcome.until

  // Atomic claim: only one request can flip is_used false → true.
  const usedAt = new Date().toISOString()
  const { data: claimed, error: claimErr } = await db.from('gift_invites')
    .update({ is_used: true, used_by: user.userId, used_at: usedAt })
    .eq('id', gift.id)
    .eq('is_used', false)
    .select('id')
  if (claimErr) return failed('claim', claimErr)
  if (!claimed?.length) return res.status(404).json({ error: 'Invalid or already used gift code', code: 'gift_invalid' })

  try {
    // Only while the plan is still the one the decision was made about (two codes
    // at once, or a payment arriving right now).
    let up = db.from('users').update({ plan_id: gift.plan_id, plan_expires_at: expiresAt }).eq('id', user.userId)
    up = me.plan_id ? up.eq('plan_id', me.plan_id) : up.is('plan_id', null)
    up = me.plan_expires_at ? up.eq('plan_expires_at', me.plan_expires_at) : up.is('plan_expires_at', null)
    const { data: applied, error: uErr } = await up.select('id')
    if (uErr) throw new Error(uErr.message)
    if (!applied?.length) throw new Error('the plan changed meanwhile')

    await upsertSubscriptionRow(db, {
      user_id: user.userId,
      plan_id: gift.plan_id,
      status: 'active',
      billing_cycle: 'monthly',
      current_period_start: usedAt,
      current_period_end: expiresAt,
      cancel_at_period_end: false,
      stripe_subscription_id: null,
      updated_at: usedAt,
    })

    await insertCodedNotification({
      userId: user.actualUserId || user.userId,
      type: 'success',
      code: 'gift_redeemed',
      params: { plan: plan.name, days: durationDays },
      title: '🎁 Gift Code Redeemed!',
      body: `${plan.name} plan activated for ${durationDays} days`,
      link: '/dashboard/billing',
    })

    await logAction({ userId: user.userId, action: 'gift_redeemed', resource: 'gift_invite', resourceId: gift.id, details: { plan_id: gift.plan_id, duration_days: durationDays }, ipAddress: getClientIp(req) })

    return res.status(200).json({
      success: true,
      plan: plan.name,
      duration_days: durationDays,
      expires_at: expiresAt,
    })
  } catch (e) {
    console.error('[redeem-gift] activation failed:', (e as Error)?.message)
    // Release the claim so the code is not burned by a server error.
    await db.from('gift_invites').update({ is_used: false, used_by: null, used_at: null })
      .eq('id', gift.id).eq('used_by', user.userId)
    return res.status(500).json({ error: 'Could not redeem gift code', code: 'server_error' })
  }
}
