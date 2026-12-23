import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin, bumpTokenVersion } from '@/lib/auth'
import { stopSuspendedAccount } from '@/lib/account-state'
import { logAction, getClientIp } from '@/lib/middleware'
import { pick } from '@/lib/security'
import { cancelStripeSubscription, upsertSubscriptionRow, LIVE_SUB_STATUSES } from '@/lib/stripe'

const SENSITIVE_USER_FIELDS = ['password_hash', 'api_key', 'api_key_hash', 'otp_secret', 'two_factor_secret', 'totp_secret', 'reset_token', 'reset_token_expires', 'token_version']

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  const id = String(req.query.id || '')
  if (!id) return res.status(400).json({ error: 'id required' })

  if (req.method === 'GET') {
    const { data: user } = await db.from('users').select('*, plans(*)').eq('id', id).single()
    if (!user) return res.status(404).json({ error: 'User not found' })
    for (const f of SENSITIVE_USER_FIELDS) delete (user as Record<string, unknown>)[f]
    const { data: rawInstances } = await db.from('whatsapp_instances').select('*').eq('user_id', id)
    // Never ship tokens/session blobs to the browser.
    const instances = (rawInstances || []).map(i => {
      const { access_token, session_data, qr_code, webhook_secret, verify_token, webhook_verify_token, register_pin, ...rest } = i as Record<string, unknown>
      void access_token; void session_data; void qr_code; void webhook_secret; void verify_token; void webhook_verify_token; void register_pin
      return rest
    })
    const { count: msgCount } = await db.from('messages').select('*', { count: 'exact', head: true }).eq('user_id', id)
    const { count: contactCount } = await db.from('contacts').select('*', { count: 'exact', head: true }).eq('user_id', id)
    // Live = active, trialing or past_due (not only 'active').
    const { data: subscription } = await db.from('subscriptions').select('*, plans(*)').eq('user_id', id).in('status', [...LIVE_SUB_STATUSES]).order('created_at', { ascending: false }).limit(1).maybeSingle()
    const sid = String(subscription?.stripe_subscription_id || '')
    // 'reseller' = billed on the reseller's own Stripe account ('rs:' ids, lib/reseller-stripe.ts).
    const billing_source = !subscription ? null : sid.startsWith('apple:') ? 'apple' : sid.startsWith('google:') ? 'google' : sid.startsWith('rs:') ? 'reseller' : sid ? 'stripe' : 'manual'
    return res.status(200).json({ user, instances, subscription, billing_source, stats: { messages: msgCount, contacts: contactCount } })
  }

  if (req.method === 'PUT') {
    const body = (req.body || {}) as Record<string, unknown>
    const fields = pick<Record<string, unknown>>(body, ['is_active', 'role'])
    const update: Record<string, unknown> = {}

    if ('is_active' in fields) {
      if (typeof fields.is_active !== 'boolean') return res.status(400).json({ error: 'is_active must be boolean' })
      update.is_active = fields.is_active
    }
    if ('role' in fields) {
      if (fields.role !== 'user' && fields.role !== 'admin') return res.status(400).json({ error: 'Invalid role' })
      update.role = fields.role
    }
    if (id === admin.userId && (update.is_active === false || update.role === 'user')) {
      return res.status(400).json({ error: 'You cannot suspend or demote your own account' })
    }

    const { data: current } = await db.from('users').select('id, plan_id, plan_expires_at, role, is_active').eq('id', id).maybeSingle()
    if (!current) return res.status(404).json({ error: 'User not found' })

    const hasPlan = Object.prototype.hasOwnProperty.call(body, 'plan_id')
    const hasExpiry = Object.prototype.hasOwnProperty.call(body, 'plan_expires_at')
    let expiresAt: string | null = null
    if (hasExpiry && body.plan_expires_at) {
      const d = new Date(String(body.plan_expires_at))
      if (isNaN(d.getTime())) return res.status(400).json({ error: 'Invalid plan_expires_at' })
      expiresAt = d.toISOString()
    }

    let subscriptionAction: 'none' | 'assign' | 'cancel' = 'none'
    let newPlanId: string | null = null
    // Note codes (translated by the admin UI): apple_expiry_unchanged,
    // stripe_subscription_cancelled, stripe_expiry_unchanged.
    const notes: string[] = []

    if (hasPlan || hasExpiry) {
      const { data: liveSub } = await db.from('subscriptions')
        .select('id, plan_id, stripe_subscription_id, status')
        .eq('user_id', id)
        .not('stripe_subscription_id', 'is', null)
        .in('status', [...LIVE_SUB_STATUSES])
        .limit(1).maybeSingle()

      newPlanId = hasPlan ? ((body.plan_id === '' || body.plan_id === null) ? null : String(body.plan_id)) : current.plan_id
      // Choosing the Free plan = removing the paid plan (cancels billing below); the DB
      // trigger (migration 044) then puts the account on Free.
      if (newPlanId) {
        const { data: freeRows } = await db.from('plans').select('id, name').ilike('name', 'free').limit(1)
        if (freeRows?.[0]?.id === newPlanId && current.plan_id !== newPlanId) newPlanId = null
      }

      if (newPlanId) {
        const { data: plan } = await db.from('plans').select('id').eq('id', newPlanId).maybeSingle()
        if (!plan) return res.status(400).json({ error: 'Plan not found' })
      }

      const liveSid = String(liveSub?.stripe_subscription_id || '')
      const appleBilled = liveSid.startsWith('apple:')
      const googleBilled = liveSid.startsWith('google:')
      if (liveSub && (appleBilled || googleBilled)) {
        // App Store / Google Play: only the customer (store settings) or the store can cancel or refund.
        // Removing the plan here would come back on the next renewal notification.
        if (hasPlan && newPlanId !== current.plan_id) {
          return appleBilled
            ? res.status(409).json({ error: 'This user pays through Apple In-App Purchase. The plan can only be changed or cancelled by the user in their Apple ID settings (or refunded by Apple).', code: 'apple_billed' })
            : res.status(409).json({ error: 'This user pays through Google Play. The plan can only be changed or cancelled by the user in Google Play (or refunded in Play Console).', code: 'google_billed' })
        }
        if (hasExpiry) notes.push(appleBilled ? 'apple_expiry_unchanged' : 'google_expiry_unchanged')
      } else if (liveSub) {
        if (hasPlan && newPlanId === null) {
          // Admin removes the plan → stop the Stripe billing too (platform
          // account, or the reseller's own account for 'rs:' ids).
          try {
            await cancelStripeSubscription(liveSub.stripe_subscription_id as string)
            notes.push('stripe_subscription_cancelled')
          } catch (e) {
            console.error('[admin users] Stripe cancel failed:', (e as Error)?.message)
            return res.status(502).json({ error: 'Could not cancel the user\'s Stripe subscription. The plan was not changed.' })
          }
          update.plan_id = null
          update.plan_expires_at = null
          subscriptionAction = 'cancel'
        } else if (newPlanId !== current.plan_id && newPlanId !== liveSub.plan_id) {
          return res.status(409).json({ error: 'This user has an active Stripe subscription. Change the plan in Stripe, or remove the plan first (which cancels the subscription).' })
        } else {
          // Same plan: billing is managed by Stripe; leave plan and expiry as-is.
          if (hasExpiry) notes.push('stripe_expiry_unchanged')
        }
      } else if (hasPlan && newPlanId === null) {
        update.plan_id = null
        update.plan_expires_at = null
        subscriptionAction = 'cancel'
      } else if (newPlanId) {
        update.plan_id = newPlanId
        update.plan_expires_at = hasExpiry ? expiresAt : (newPlanId === current.plan_id ? current.plan_expires_at : null)
        subscriptionAction = 'assign'
      }
    }

    if (!Object.keys(update).length) {
      return res.status(200).json({ user: current, notes })
    }

    update.updated_at = new Date().toISOString()
    const { data, error } = await db.from('users')
      .update(update)
      .eq('id', id).select('id, email, name, role, plan_id, plan_expires_at, is_active, created_at, updated_at').single()
    if (error) {
      console.error('[admin users] update failed:', error.message)
      return res.status(500).json({ error: 'Failed to update user' })
    }

    // Suspension or a role change must end every existing session now.
    const roleChanged = 'role' in update && update.role !== current.role
    const suspended = update.is_active === false && current.is_active !== false
    if (roleChanged || suspended) await bumpTokenVersion(id)
    if (suspended) await stopSuspendedAccount(id)

    try {
      if (subscriptionAction === 'assign' && newPlanId) {
        const expires = (update.plan_expires_at as string | null) || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
        await upsertSubscriptionRow(db, {
          user_id: id,
          plan_id: newPlanId,
          status: 'active',
          billing_cycle: 'monthly',
          current_period_start: new Date().toISOString(),
          current_period_end: expires,
          cancel_at_period_end: false,
          stripe_subscription_id: null,
          updated_at: new Date().toISOString(),
        })
      } else if (subscriptionAction === 'cancel') {
        await db.from('subscriptions').update({ status: 'cancelled', updated_at: new Date().toISOString() })
          .eq('user_id', id).in('status', [...LIVE_SUB_STATUSES])
      }
    } catch (e) {
      console.error('[admin users] subscription sync failed:', (e as Error)?.message)
    }

    await logAction({
      userId: admin.userId, action: 'admin_update_user', resource: 'user', resourceId: id,
      details: { changes: update, notes }, ipAddress: getClientIp(req),
    })
    return res.status(200).json({ user: data, notes })
  }

  if (req.method === 'DELETE') {
    if (id === admin.userId) return res.status(400).json({ error: 'You cannot suspend your own account' })
    await db.from('users').update({ is_active: false }).eq('id', id)
    await bumpTokenVersion(id)
    await stopSuspendedAccount(id)
    await logAction({ userId: admin.userId, action: 'admin_suspend_user', resource: 'user', resourceId: id, ipAddress: getClientIp(req) })
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
