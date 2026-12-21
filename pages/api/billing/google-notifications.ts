import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { tokenMatches } from '@/lib/store-iap/google-state'
import { handleRtdn } from '@/lib/store-iap/rtdn'

/**
 * Google Play Real-time developer notifications (RTDN), delivered by a Cloud
 * Pub/Sub PUSH subscription to:
 *
 *   https://waabek.com/api/billing/google-notifications?token=<GOOGLE_PLAY_RTDN_TOKEN>
 *
 * Auth: the shared secret in ?token= (env GOOGLE_PLAY_RTDN_TOKEN, compared in
 * constant time). Chosen over Pub/Sub OIDC JWT verification because it needs
 * no Google public-key fetch on every push and no extra IAM setup; the URL is
 * only known to Pub/Sub. Without the env var every push is refused (401).
 *
 * Each notification only says "something changed for this token": the purchase
 * is re-read from the Play Developer API (subscriptionsv2.get) and applied —
 * renewals, grace period, account hold, pause, cancellation, expiry,
 * revocation, voided purchases (refunds). Idempotent: handled messageIds are
 * recorded (google_play_notifications, migration 393) and re-reading the state
 * twice gives the same result. Logic: lib/store-iap/rtdn.ts.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!tokenMatches(req.query.token, process.env.GOOGLE_PLAY_RTDN_TOKEN)) return res.status(401).json({ error: 'Unauthorized' })
  const r = await handleRtdn(supabaseAdmin(), req.body)
  return res.status(r.status).json(r.body)
}
