/**
 * Reseller's own Stripe keys (lib/reseller-stripe.ts). Owner only.
 *
 * GET    → OwnStripeResponse (status, account, webhook URL + events; never a secret)
 * POST   { action: 'save', secret_key?, publishable_key?, webhook_secret?, payment_method? }
 *          Validates formats; a new secret key must pass a live Stripe call
 *          before it is stored (encrypted). Empty / omitted fields keep the
 *          stored value. → OwnStripeResponse (+ test)
 * POST   { action: 'test' } → live call with the stored key; refreshes the
 *          account details / verification. → OwnStripeResponse (+ test)
 * DELETE { force? } → removes the keys. While customers still pay on this
 *          account: 409 own_stripe_has_subscriptions; with force, every live
 *          subscription is first set to cancel at the end of its paid period
 *          ON STRIPE with the current key (so nobody keeps being billed for a
 *          plan the platform no longer syncs) — any failure aborts (502
 *          own_stripe_cancel_failed) and the keys stay.
 *
 * While customers pay on this account, a new secret key must belong to the
 * SAME Stripe account (409 own_stripe_account_change_blocked).
 *
 * Saving and testing call Stripe: rate-limited per reseller.
 * Errors: migration_required (503, migration 045 not applied),
 * reseller_profile_required (409), invalid_input, stripe_key_invalid,
 * stripe_key_permissions, stripe_unreachable, stripe_key_mode_mismatch,
 * stripe_test_keys_not_allowed, rate_limited, encryption_unavailable.
 */
import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitByKey } from '@/lib/middleware'
import { secretsKey } from '@/lib/secret-box'
import {
  OWN_STRIPE_EVENTS, PUBLISHABLE_KEY_RE, SECRET_KEY_RE, WEBHOOK_SECRET_RE, cancelOwnKeysSubscriptionsAtPeriodEnd,
  countLiveOwnKeysSubscriptions, decryptResellerSecret, encryptResellerSecret, keyIsLive, loadOwnStripeRow,
  newWebhookToken, ownKeySeesLiveSubscriptions, ownStripeClient, ownStripeState, ownStripeWebhookUrl,
  platformAllowsTestKeys, stripeErrorSummary, testStripeKey, type KeyTestResult, type OwnStripeRow,
} from '@/lib/reseller-stripe'

type DB = ReturnType<typeof supabaseAdmin>

const TEST_LIMIT = { maxRequests: 10, windowMs: 10 * 60 * 1000 }

function respond(row: OwnStripeRow | null, migrated: boolean, extra: Record<string, unknown> = {}) {
  const state = ownStripeState(row, migrated)
  return {
    ...state,
    migration_required: !migrated,
    webhook_url: migrated ? ownStripeWebhookUrl(row?.own_stripe_webhook_token) : null,
    webhook_events: OWN_STRIPE_EVENTS,
    payment_method: row?.payment_method || null,
    test_keys_allowed: platformAllowsTestKeys(),
    ...extra,
  }
}

const testFields = (t: Extract<KeyTestResult, { ok: true }>) => ({
  own_stripe_verified_at: new Date().toISOString(),
  own_stripe_account_id: t.account.id,
  own_stripe_account_name: t.account.name,
  own_stripe_account_country: t.account.country,
  own_stripe_livemode: t.account.livemode,
})

async function update(db: DB, userId: string, fields: Record<string, unknown>) {
  const { error } = await db.from('reseller_profiles').update({ ...fields, updated_at: new Date().toISOString() }).eq('user_id', userId)
  if (error) throw new Error(error.message)
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()
  res.setHeader('Cache-Control', 'no-store')

  let loaded: { row: OwnStripeRow | null; migrated: boolean }
  try {
    loaded = await loadOwnStripeRow(db, { userId: user.userId })
  } catch (e) {
    console.error('[reseller/own-stripe] load failed:', (e as Error).message)
    return res.status(500).json({ error: 'Could not load payment settings', code: 'server_error' })
  }
  const { row, migrated } = loaded

  if (req.method === 'GET') {
    const live = row && migrated ? await countLiveOwnKeysSubscriptions(db, user.userId) : 0
    return res.status(200).json(respond(row, migrated, { live_subscriptions: live }))
  }

  if (!['POST', 'DELETE'].includes(req.method || '')) return res.status(405).json({ error: 'Method not allowed' })
  if (!migrated) return res.status(503).json({ error: 'Own Stripe keys need database migration 045.', code: 'migration_required' })
  if (!row) return res.status(409).json({ error: 'Save your reseller settings first.', code: 'reseller_profile_required' })

  // ── Remove keys ─────────────────────────────────────────
  if (req.method === 'DELETE') {
    const force = req.body?.force === true || req.query.force === '1'
    const live = await countLiveOwnKeysSubscriptions(db, user.userId)
    if (live > 0 && !force) {
      return res.status(409).json({ error: 'Clients still have active subscriptions on this Stripe account. Ask them to cancel, or remove the keys anyway to cancel every subscription at the end of its paid period.', code: 'own_stripe_has_subscriptions', count: live })
    }
    if (live > 0) {
      // Stop the billing on Stripe FIRST, with the key we are about to remove.
      const secret = decryptResellerSecret(user.userId, 'own_stripe_secret_key', row.own_stripe_secret_key)
      if (!secret) return res.status(502).json({ error: 'Could not cancel the subscriptions on Stripe: the saved key cannot be used. Cancel them in your Stripe dashboard, then try again.', code: 'own_stripe_cancel_failed' })
      const r = await cancelOwnKeysSubscriptionsAtPeriodEnd(db, user.userId, ownStripeClient(secret))
      if (r.failed > 0) {
        return res.status(502).json({ error: 'Some subscriptions could not be cancelled on Stripe. Nothing was removed. Try again, or cancel them in your Stripe dashboard.', code: 'own_stripe_cancel_failed', cancelled: r.cancelled, failed: r.failed })
      }
    }
    try {
      await update(db, user.userId, {
        own_stripe_secret_key: null,
        own_stripe_publishable_key: null,
        own_stripe_webhook_secret: null,
        own_stripe_verified_at: null,
        own_stripe_account_id: null,
        own_stripe_account_name: null,
        own_stripe_account_country: null,
        own_stripe_livemode: null,
        own_stripe_webhook_verified_at: null,
      })
      if (live > 0) {
        // Cancelled on Stripe at period end above; the platform can no longer
        // read these subscriptions: customers keep the plan until the paid
        // period ends (expiry cron), then buy again.
        const { error } = await db.from('subscriptions')
          .update({ status: 'cancelled', cancel_at_period_end: true, updated_at: new Date().toISOString() })
          .like('stripe_subscription_id', `rs:${user.userId}:%`)
          .in('status', ['active', 'trialing', 'past_due'])
        if (error) console.error('[reseller/own-stripe] closing subscriptions failed:', error.message)
      }
    } catch (e) {
      console.error('[reseller/own-stripe] remove failed:', (e as Error).message)
      return res.status(500).json({ error: 'Could not remove the keys', code: 'server_error' })
    }
    const after = await loadOwnStripeRow(db, { userId: user.userId })
    return res.status(200).json(respond(after.row, after.migrated, { live_subscriptions: 0 }))
  }

  const body = (req.body || {}) as Record<string, unknown>
  const action = body.action

  if (action !== 'save' && action !== 'test') return res.status(400).json({ error: 'Unknown action', code: 'invalid_input' })
  if (!secretsKey()) {
    console.error('[reseller/own-stripe] no encryption key (RESELLER_SECRETS_KEY / JWT_SECRET)')
    return res.status(503).json({ error: 'Secure storage is not configured.', code: 'encryption_unavailable' })
  }

  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const fields: Record<string, unknown> = {}
  let secret: string | null = decryptResellerSecret(user.userId, 'own_stripe_secret_key', row.own_stripe_secret_key)
  let test: KeyTestResult | null = null

  if (action === 'save') {
    const sk = str(body.secret_key)
    const pk = str(body.publishable_key)
    const wh = str(body.webhook_secret)
    if (sk && !SECRET_KEY_RE.test(sk)) return res.status(400).json({ error: 'Invalid secret key', code: 'invalid_input', field: 'secret_key' })
    if (pk && !PUBLISHABLE_KEY_RE.test(pk)) return res.status(400).json({ error: 'Invalid publishable key', code: 'invalid_input', field: 'publishable_key' })
    if (wh && !WEBHOOK_SECRET_RE.test(wh)) return res.status(400).json({ error: 'Invalid webhook signing secret', code: 'invalid_input', field: 'webhook_secret' })
    const pm = body.payment_method
    if (pm !== undefined && pm !== null && pm !== 'stripe_own' && pm !== 'both') return res.status(400).json({ error: 'Invalid payment method', code: 'invalid_input' })

    const effectiveSecret = sk || secret
    const effectivePk = pk || row.own_stripe_publishable_key || ''
    if (effectiveSecret && effectivePk && keyIsLive(effectiveSecret) !== keyIsLive(effectivePk)) {
      return res.status(400).json({ error: 'The secret and publishable keys must both be live or both be test keys.', code: 'stripe_key_mode_mismatch' })
    }
    if (sk && !keyIsLive(sk) && !platformAllowsTestKeys()) {
      return res.status(400).json({ error: 'Use your live Stripe keys.', code: 'stripe_test_keys_not_allowed' })
    }

    if (sk) {
      if (!(await rateLimitByKey(res, `own-stripe-test:${user.userId}`, TEST_LIMIT))) return
      test = await testStripeKey(sk)
      if (!test.ok) return res.status(400).json({ error: 'Stripe rejected this key.', code: test.code })
      // Customers paying on the current account: the new key must reach the
      // same account (a key rotation), or their subscriptions could no longer
      // be synced or cancelled while Stripe keeps billing them.
      if (sk !== secret && (await countLiveOwnKeysSubscriptions(db, user.userId)) > 0) {
        const sameById = !!test.account.id && !!row.own_stripe_account_id && test.account.id === row.own_stripe_account_id
        let same = sameById
        if (!same && (!test.account.id || !row.own_stripe_account_id)) {
          try {
            same = await ownKeySeesLiveSubscriptions(db, user.userId, ownStripeClient(sk))
          } catch (e) {
            console.error('[reseller/own-stripe] account check failed:', stripeErrorSummary(e))
            same = false
          }
        }
        if (!same) {
          return res.status(409).json({ error: 'Clients still pay on your current Stripe account. Use a key of the same account, or move those clients first.', code: 'own_stripe_account_change_blocked' })
        }
      }
      Object.assign(fields, testFields(test))
      fields.own_stripe_secret_key = encryptResellerSecret(user.userId, 'own_stripe_secret_key', sk)
      if (sk !== secret) fields.own_stripe_webhook_verified_at = null // possibly another account: verify the webhook again
      secret = sk
    }
    if (pk) fields.own_stripe_publishable_key = pk
    if (wh) {
      fields.own_stripe_webhook_secret = encryptResellerSecret(user.userId, 'own_stripe_webhook_secret', wh)
      const prev = decryptResellerSecret(user.userId, 'own_stripe_webhook_secret', row.own_stripe_webhook_secret)
      if (prev !== wh) fields.own_stripe_webhook_verified_at = null
    }
    if (pm) fields.payment_method = pm
    if (!Object.keys(fields).length) return res.status(400).json({ error: 'Nothing to save', code: 'invalid_input' })
  } else {
    // ── Test the stored key ───────────────────────────────
    if (!secret) return res.status(400).json({ error: 'No secret key saved', code: 'no_secret_key' })
    if (!(await rateLimitByKey(res, `own-stripe-test:${user.userId}`, TEST_LIMIT))) return
    test = await testStripeKey(secret)
    if (test.ok) Object.assign(fields, testFields(test))
    // A revoked / wrong key stops being used for checkouts.
    else if (test.code === 'stripe_key_invalid') fields.own_stripe_verified_at = null
  }

  // Legacy plaintext secrets are re-encrypted on this write.
  if (row.own_stripe_secret_key && !fields.own_stripe_secret_key && secret && !String(row.own_stripe_secret_key).startsWith('enc:')) {
    fields.own_stripe_secret_key = encryptResellerSecret(user.userId, 'own_stripe_secret_key', secret)
  }
  if (row.own_stripe_webhook_secret && !fields.own_stripe_webhook_secret && !String(row.own_stripe_webhook_secret).startsWith('enc:')) {
    const wh = decryptResellerSecret(user.userId, 'own_stripe_webhook_secret', row.own_stripe_webhook_secret)
    if (wh) fields.own_stripe_webhook_secret = encryptResellerSecret(user.userId, 'own_stripe_webhook_secret', wh)
  }
  if (!row.own_stripe_webhook_token) fields.own_stripe_webhook_token = newWebhookToken()

  try {
    if (Object.keys(fields).length) await update(db, user.userId, fields)
  } catch (e) {
    console.error('[reseller/own-stripe] save failed:', (e as Error).message)
    return res.status(500).json({ error: 'Could not save the keys', code: 'server_error' })
  }

  const after = await loadOwnStripeRow(db, { userId: user.userId })
  const live = await countLiveOwnKeysSubscriptions(db, user.userId)
  const testOut = test ? (test.ok ? { ok: true, account: test.account } : { ok: false, code: test.code }) : null
  if (action === 'test' && test && !test.ok) {
    return res.status(400).json({ ...respond(after.row, after.migrated, { live_subscriptions: live }), test: testOut, error: 'Stripe rejected this key.', code: test.code })
  }
  return res.status(200).json(respond(after.row, after.migrated, { live_subscriptions: live, test: testOut }))
}
