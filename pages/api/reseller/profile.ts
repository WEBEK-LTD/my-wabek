import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { v4 as uuidv4 } from 'uuid'
import { isMissingDbObject } from '@/lib/db-compat'
import { totalPastEnd } from '@/lib/contacts-query'
import { secretsKey } from '@/lib/secret-box'
import { PUBLISHABLE_KEY_RE, SECRET_KEY_RE, WEBHOOK_SECRET_RE, countLiveOwnKeysSubscriptions, encryptResellerSecret } from '@/lib/reseller-stripe'

/** Clients per page of the client list. */
const CLIENTS_PAGE = 100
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
    const page = Math.min(Math.max(parseInt(String(req.query.clients_page || '1'), 10) || 1, 1), 10_000)
    const failed = (what: string, message: string) => {
      console.error(`[reseller/profile] ${what} could not be read:`, message)
      return res.status(500).json({ error: 'Could not load your reseller account', code: 'server_error' })
    }
    const clients = () => db.from('reseller_referrals')
      .select('*, referred_user:referred_user_id(name, email, created_at)', { count: 'exact' }).eq('reseller_id', user.userId)
      .order('created_at', { ascending: false }).order('id').range((page - 1) * CLIENTS_PAGE, page * CLIENTS_PAGE - 1)
    // Further pages of the client list (?clients_page=2 …).
    if (page > 1) {
      const { data, count, error } = await clients()
      if (error && totalPastEnd(error) === null) return failed('clients', error.message)
      return res.status(200).json({ referrals: data || [], referrals_total: count ?? totalPastEnd(error) ?? 0 })
    }
    const [profile, referrals, payouts, reversals] = await Promise.all([
      db.from('reseller_profiles').select('*').eq('user_id', user.userId).maybeSingle(),
      clients(),
      db.from('reseller_payouts').select('*').eq('reseller_id', user.userId).order('created_at', { ascending: false }).limit(10),
      // Earnings taken back after a refund or dispute (migration 496; none before it).
      db.from('reseller_earnings').select('id, amount, source, created_at, referred_user:referred_user_id(name, email)')
        .eq('reseller_id', user.userId).not('reverses_id', 'is', null).lt('amount', 0).order('created_at', { ascending: false }).limit(50),
    ])
    // Never zeros for something that could not be read: the page shows an error with "Try again".
    if (profile.error) return failed('profile', profile.error.message)
    if (referrals.error) return failed('clients', referrals.error.message)
    if (payouts.error) return failed('payouts', payouts.error.message)
    if (reversals.error && !isMissingDbObject(reversals.error)) return failed('reversals', reversals.error.message)
    return res.status(200).json({
      profile: sanitize(profile.data), referrals: referrals.data || [], referrals_total: referrals.count || 0, clients_page_size: CLIENTS_PAGE,
      payouts: payouts.data || [], reversals: reversals.data || [],
    })
  }

  if (req.method === 'PUT') {
    const body = req.body || {}
    const { data: existing, error: readErr } = await db.from('reseller_profiles').select('id').eq('user_id', user.userId).maybeSingle()
    if (readErr) {
      // Not knowing whether there is a profile must never look like "there is none":
      // a new one starts without approval and without a balance.
      console.error('[reseller/profile] lookup failed:', readErr.message)
      return res.status(500).json({ error: 'Could not save profile', code: 'server_error' })
    }

    const changes: Record<string, unknown> = { updated_at: new Date().toISOString() }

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
          changes[field] = value
          continue
        }
        if (!secretsKey()) return res.status(503).json({ error: 'Secure storage is not configured.', code: 'encryption_unavailable' })
        changes[field] = encryptResellerSecret(user.userId, field as 'own_stripe_secret_key' | 'own_stripe_webhook_secret', value)
        if (field === 'own_stripe_secret_key') newSecretKey = true
      }
    }
    if (body.payment_method !== undefined && body.payment_method !== null) {
      if (!PAYMENT_METHODS.includes(body.payment_method)) return res.status(400).json({ error: 'Invalid payment method', code: 'invalid_input' })
      changes.payment_method = body.payment_method
    }
    if (body.payout_schedule !== undefined && body.payout_schedule !== null) {
      if (!PAYOUT_SCHEDULES.includes(body.payout_schedule)) return res.status(400).json({ error: 'Invalid payout schedule', code: 'invalid_input' })
      changes.payout_schedule = body.payout_schedule
    }
    if (body.payout_method !== undefined && body.payout_method !== null) {
      if (!PAYOUT_METHODS.includes(body.payout_method)) return res.status(400).json({ error: 'Invalid payout method', code: 'invalid_input' })
      changes.payout_method = body.payout_method
    }
    if (body.payout_details !== undefined && body.payout_details !== null) {
      if (typeof body.payout_details !== 'object' || Array.isArray(body.payout_details) || JSON.stringify(body.payout_details).length > 4000) {
        return res.status(400).json({ error: 'Invalid payout details', code: 'invalid_input' })
      }
      changes.payout_details = body.payout_details
    }

    // Approval and balances are only ever written for a new profile. An existing one is
    // updated, never replaced, so the admin's decision and the money stay as they are.
    const update = () => db.from('reseller_profiles').update(changes).eq('user_id', user.userId).select().single()
    let { data, error } = existing ? await update() : await db.from('reseller_profiles').insert({
      ...changes, id: uuidv4(), user_id: user.userId, is_approved: false, balance_pending: 0, balance_paid: 0, balance_total: 0,
      referral_commission_pct: 0, created_at: new Date().toISOString(),
    }).select().single()
    if (error?.code === '23505') ({ data, error } = await update()) // saved twice at the same moment
    if (error) {
      console.error('[reseller/profile] save failed:', error.message)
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
