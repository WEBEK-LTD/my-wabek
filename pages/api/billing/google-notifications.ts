import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { verifyRtdnPush } from '@/lib/store-iap/rtdn-auth'
import { handleRtdn } from '@/lib/store-iap/rtdn'

/**
 * Google Play Real-time developer notifications (RTDN), delivered by the Cloud
 * Pub/Sub PUSH subscription that scripts/play-billing-setup.mjs creates:
 *
 *   https://waabek.com/api/billing/google-notifications
 *
 * Auth (lib/store-iap/rtdn-auth.ts): Pub/Sub OIDC — a Google-signed ID token
 * for the Google Play service account, audience = this URL. Fallback for a
 * subscription created without OIDC: ?token=<GOOGLE_PLAY_RTDN_TOKEN>.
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
  const auth = await verifyRtdnPush({ authorization: req.headers.authorization, token: req.query.token })
  if (!auth.ok) {
    console.warn('[google-notifications] refused:', auth.reason)
    return res.status(401).json({ error: 'Unauthorized' })
  }
  const r = await handleRtdn(supabaseAdmin(), req.body)
  return res.status(r.status).json(r.body)
}
