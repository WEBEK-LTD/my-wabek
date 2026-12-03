/**
 * Webhook endpoint of ONE reseller's own Stripe account (reseller own keys).
 * URL: /api/reseller/stripe-webhook/<own_stripe_webhook_token> — the token is
 * a random public id (migration 045); authenticity comes from the
 * Stripe-Signature header, verified with that reseller's webhook signing
 * secret (stored encrypted). Unknown token, missing secret or bad signature
 * all get the same 400 (nothing is revealed about which one failed).
 *
 * Idempotency: processed_stripe_events (shared with the platform and Connect
 * webhooks), keyed 'rs:<resellerId>:<evt_id>'.
 * Processing: lib/reseller-stripe-webhook.ts.
 */
import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { readRawBody } from '@/lib/raw-body'
import {
  WEBHOOK_TOKEN_RE, decryptResellerSecret, keyIsLive, loadOwnStripeRow, ownStripeClient, platformAllowsTestKeys, stripeErrorSummary,
} from '@/lib/reseller-stripe'
import { OWN_HANDLED_EVENTS, processOwnStripeEvent, verifyOwnStripeEvent } from '@/lib/reseller-stripe-webhook'

export const config = { api: { bodyParser: false } }

const invalid = (res: NextApiResponse) => res.status(400).json({ error: 'Invalid signature' })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const token = typeof req.query.id === 'string' ? req.query.id : ''
  if (!WEBHOOK_TOKEN_RE.test(token)) return invalid(res)

  let raw: Buffer
  try {
    raw = await readRawBody(req, 512 * 1024)
  } catch {
    return res.status(413).json({ error: 'Payload too large' })
  }

  const db = supabaseAdmin()
  let row
  try {
    row = (await loadOwnStripeRow(db, { token })).row
  } catch (e) {
    console.error('[own-stripe-webhook] profile lookup failed:', (e as Error).message)
    return res.status(500).json({ error: 'Temporary error' })
  }
  if (!row) return invalid(res)

  const resellerId = row.user_id
  const webhookSecret = decryptResellerSecret(resellerId, 'own_stripe_webhook_secret', row.own_stripe_webhook_secret)
  if (!webhookSecret) return invalid(res)

  const event = verifyOwnStripeEvent(raw, req.headers['stripe-signature'], webhookSecret)
  if (!event) return invalid(res)

  // First correctly signed event: the endpoint is set up right.
  if (!row.own_stripe_webhook_verified_at) {
    const { error } = await db.from('reseller_profiles')
      .update({ own_stripe_webhook_verified_at: new Date().toISOString() })
      .eq('user_id', resellerId).is('own_stripe_webhook_verified_at', null)
    if (error) console.error('[own-stripe-webhook] could not mark the webhook verified:', error.message)
  }

  if (event.account) return res.status(200).json({ received: true, ignored: 'connect event' })
  if (!OWN_HANDLED_EVENTS.has(event.type)) return res.status(200).json({ received: true, ignored: event.type })
  // Test-mode events never grant plans while the platform runs on live keys.
  if (!event.livemode && !platformAllowsTestKeys()) return res.status(200).json({ received: true, ignored: 'test mode' })

  const secretKey = decryptResellerSecret(resellerId, 'own_stripe_secret_key', row.own_stripe_secret_key)
  if (!secretKey) {
    // Keys removed after the endpoint was set up: nothing to sync with. Ask
    // Stripe to retry later (the reseller may save the key again).
    console.warn(`[own-stripe-webhook] reseller ${resellerId}: no usable secret key — event ${event.id} not processed`)
    return res.status(503).json({ error: 'Not configured' })
  }
  if (keyIsLive(secretKey) !== !!event.livemode) {
    // A test event for a live key (or the opposite) cannot be re-read with this key.
    return res.status(200).json({ received: true, ignored: 'mode mismatch' })
  }

  // Idempotency: first writer wins; duplicates are acknowledged and skipped.
  const claimId = `rs:${resellerId}:${event.id}`
  let claimed = false
  const { error: dupErr } = await db.from('processed_stripe_events').insert({ id: claimId })
  if (dupErr) {
    if ((dupErr as { code?: string }).code === '23505') return res.status(200).json({ received: true, duplicate: true })
    if (isMissingDbObject(dupErr)) {
      warnMissingOnce('processed_stripe_events', dupErr)
    } else {
      console.error('[own-stripe-webhook] idempotency insert failed:', dupErr.message)
      return res.status(500).json({ error: 'Temporary error' })
    }
  } else {
    claimed = true
  }

  try {
    const outcome = await processOwnStripeEvent(db, ownStripeClient(secretKey), event, resellerId)
    return res.status(200).json({ received: true, outcome })
  } catch (err) {
    console.error(`[own-stripe-webhook] processing ${event.id} (${event.type}) failed:`, (err as { type?: string })?.type ? stripeErrorSummary(err) : (err as Error)?.message)
    if (claimed) await db.from('processed_stripe_events').delete().eq('id', claimId)
    return res.status(500).json({ error: 'Processing failed' })
  }
}
