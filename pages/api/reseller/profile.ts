import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { v4 as uuidv4 } from 'uuid'
import { isMissingDbObject } from '@/lib/db-compat'
import { secretsKey } from '@/lib/secret-box'
import { PUBLISHABLE_KEY_RE, SECRET_KEY_RE, WEBHOOK_SECRET_RE, countLiveOwnKeysSubscriptions, encryptResellerSecret } from '@/lib/reseller-stripe'

const PAYMENT_METHODS = ['platform', 'stripe_own', 'both']
const PAYOUT_SCHEDULES = ['weekly', 'biweekly', 'monthly']
const PAYOUT_METHODS = ['bank_transfer', 'paypal', 'wise', 'crypto']
const SECRET_FIELDS = ['own_stripe_secret_key', 'own_stripe_webhook_secret', 'own_stripe_publishable_key', 'stripe_connect_access_token', 'stripe_connect_refresh_token']

/**
 * Never send secrets to the browser — only whether they are configured (and
 * the last 4 characters of the publishable key). The full own-Stripe status is
 * GET /api/reseller/own-stripe.
 */
function sanitize(profile: Record<string, any> | null) {
  if (!profile) return null
  const out: Record<string, unknown> = { ...profile }
  for (const k of SECRET_FIELDS) delete out[k]
  out.has_stripe_connect = !!profile.stripe_connect_account_id
  out.has_stripe_key = !!profile.own_stripe_secret_key
  out.has_stripe_webhook_secret = !!profile.own_stripe_webhook_secret
  out.stripe_publishable_key_last4 = profile.own_stripe_publishable_key ? String(profile.own_stripe_publishable_key).slice(-4) : null
  return out
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data } = await db.from('reseller_profiles').select('*').eq('user_id', user.userId).maybeSingle()
    const { data: referrals } = await db.from('reseller_referrals').select('*, referred_user:referred_user_id(name, email, created_at)').eq('reseller_id', user.userId)
    const { data: payouts } = await db.from('reseller_payouts').select('*').eq('reseller_id', user.userId).order('created_at', { ascending: false }).limit(10)
    // Earnings taken back after a refund or dispute (migration 496; none before it).
    const { data: reversals } = await db.from('reseller_earnings').select('id, amount, source, created_at, referred_user:referred_user_id(name, email)')
      .eq('reseller_id', user.userId).not('reverses_id', 'is', null).lt('amount', 0).order('created_at', { ascending: false }).limit(50)
    return res.status(200).json({ profile: sanitize(data), referrals: referrals || [], payouts: payouts || [], reversals: reversals || [] })
  }

  if (req.method === 'PUT') {
    const body = req.body || {}
    const { data: existing } = await db.from('reseller_profiles').select('id').eq('user_id', user.userId).maybeSingle()

    const upsertData: Record<string, unknown> = {
      id: existing?.id || uuidv4(),
      user_id: user.userId,
      updated_at: new Date().toISOString(),
    }

    // Reseller's own Stripe keys: write-only. Only replaced when a new, well-formed
    // value is sent; an empty/omitted field keeps the stored secret. Secrets are
    // stored encrypted (lib/secret-box.ts). A new secret key is NOT active until
    // it passes a live test (POST /api/reseller/own-stripe action=test).
    const keyRules: [string, RegExp][] = [
      ['own_stripe_secret_key', SECRET_KEY_RE],
      ['own_stripe_publishable_key', PUBLISHABLE_KEY_RE],
      ['own_stripe_webhook_secret', WEBHOOK_SECRET_RE],
    ]
    let newSecretKey = false
    // A new secret key is only accepted through /api/reseller/own-stripe
    // (live test + same-account check) while clients pay on the current
    // account: replacing it here could orphan subscriptions Stripe keeps billing.
    if (typeof body.own_stripe_secret_key === 'string' && body.own_stripe_secret_key.trim() &&
        (await countLiveOwnKeysSubscriptions(db, user.userId)) > 0) {
      return res.status(409).json({ error: 'Clients still pay on your current Stripe account. Change the key in “Payments — your Stripe account”.', code: 'own_stripe_account_change_blocked' })
    }
    for (const [field, re] of keyRules) {
      const v = body[field]
      if (typeof v === 'string' && v.trim()) {
        const value = v.trim()
        if (!re.test(value)) return res.status(400).json({ error: `Invalid ${field.replace(/_/g, ' ')}`, code: 'invalid_input' })
        if (field === 'own_stripe_publishable_key') {
          upsertData[field] = value
          continue
        }
        if (!secretsKey()) return res.status(503).json({ error: 'Secure storage is not configured.', code: 'encryption_unavailable' })
        upsertData[field] = encryptResellerSecret(user.userId, field as 'own_stripe_secret_key' | 'own_stripe_webhook_secret', value)
        if (field === 'own_stripe_secret_key') newSecretKey = true
      }
    }
    if (body.payment_method !== undefined && body.payment_method !== null) {
      if (!PAYMENT_METHODS.includes(body.payment_method)) return res.status(400).json({ error: 'Invalid payment method', code: 'invalid_input' })
      upsertData.payment_method = body.payment_method
    }
    if (body.payout_schedule !== undefined && body.payout_schedule !== null) {
      if (!PAYOUT_SCHEDULES.includes(body.payout_schedule)) return res.status(400).json({ error: 'Invalid payout schedule', code: 'invalid_input' })
      upsertData.payout_schedule = body.payout_schedule
    }
    if (body.payout_method !== undefined && body.payout_method !== null) {
      if (!PAYOUT_METHODS.includes(body.payout_method)) return res.status(400).json({ error: 'Invalid payout method', code: 'invalid_input' })
      upsertData.payout_method = body.payout_method
    }
    if (body.payout_details !== undefined && body.payout_details !== null) {
      if (typeof body.payout_details !== 'object' || Array.isArray(body.payout_details) || JSON.stringify(body.payout_details).length > 4000) {
        return res.status(400).json({ error: 'Invalid payout details', code: 'invalid_input' })
      }
      upsertData.payout_details = body.payout_details
    }

    // Only set these on new profiles (never override admin-controlled data)
    if (!existing) {
      upsertData.is_approved = false
      upsertData.balance_pending = 0
      upsertData.balance_paid = 0
      upsertData.balance_total = 0
      upsertData.referral_commission_pct = 0
      upsertData.created_at = new Date().toISOString()
    }

    const { data, error } = await db.from('reseller_profiles').upsert(upsertData, { onConflict: 'user_id' }).select().single()
    if (error) {
      console.error('[reseller/profile] upsert failed:', error.message)
      return res.status(500).json({ error: 'Could not save profile', code: 'server_error' })
    }
    if (newSecretKey) {
      // The new key has not been tested yet (migration 045 column; absent before).
      const { error: vErr } = await db.from('reseller_profiles')
        .update({ own_stripe_verified_at: null, own_stripe_webhook_verified_at: null }).eq('user_id', user.userId)
      if (vErr && !isMissingDbObject(vErr)) console.error('[reseller/profile] verification reset failed:', vErr.message)
    }
    return res.status(200).json({ profile: sanitize(data) })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
