import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { AppleIapError, applyAppleTransaction, verifyAppleJws, type AppleTransaction } from '@/lib/apple-iap'
import { GOOGLE_PLAY_PACKAGE, GooglePlayError, googlePlayConfigured, isPlausiblePurchaseToken } from '@/lib/store-iap/google-play-api'
import { applyGooglePurchase } from '@/lib/store-iap/google-iap'
import { parseGoogleProduct } from '@/lib/store-iap/products'

/**
 * POST — a store purchase from the mobile app (purchase or restore), verified with
 * the store before the plan is activated on the caller's account.
 *
 *   iOS     { jws }                                                   StoreKit 2 signed transaction
 *   Android { platform: 'android', productId, basePlanId?, purchaseToken, packageName? }
 *           → verified with the Play Developer API (subscriptionsv2.get): package,
 *             obfuscated account id (lib/store-iap/google-state.ts googleAccountHash),
 *             state; acknowledged; written as subscriptions 'google:<root>'.
 *           { ok, pending? } — pending = the payment is not completed yet (e.g. cash).
 *           503 google_play_not_configured without GOOGLE_PLAY_SERVICE_ACCOUNT_JSON.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  if (user.actualUserId) return res.status(403).json({ error: 'Only the account owner can manage the plan', code: 'owner_only' })

  const body = (req.body || {}) as Record<string, unknown>
  if (body.platform === 'android') return verifyAndroid(body, user.userId, res)

  const jws = body.jws
  try {
    const tx = await verifyAppleJws<AppleTransaction>(String(jws || ''))
    const result = await applyAppleTransaction(supabaseAdmin(), tx, { userId: user.userId })
    return res.status(200).json({
      ok: true,
      plan_id: result?.planId || null,
      expires_at: tx.expiresDate ? new Date(tx.expiresDate).toISOString() : null,
      environment: tx.environment || null,
    })
  } catch (e) {
    if (e instanceof AppleIapError) return res.status(e.status).json({ error: e.message, code: 'iap_rejected' })
    console.error('[iap verify] failed:', e instanceof Error ? e.message : e)
    return res.status(400).json({ error: 'Could not verify the purchase', code: 'iap_rejected' })
  }
}

async function verifyAndroid(body: Record<string, unknown>, userId: string, res: NextApiResponse) {
  if (!(await googlePlayConfigured())) {
    return res.status(503).json({ error: 'Google Play billing is not configured yet. Please try again later.', code: 'google_play_not_configured' })
  }
  const productId = String(body.productId || '')
  const basePlanId = body.basePlanId ? String(body.basePlanId) : null
  const purchaseToken = body.purchaseToken
  if (!isPlausiblePurchaseToken(purchaseToken)) return res.status(400).json({ error: 'Missing purchase token', code: 'iap_rejected' })
  if (body.packageName && body.packageName !== GOOGLE_PLAY_PACKAGE) return res.status(400).json({ error: 'Wrong app', code: 'iap_rejected' })
  if (!/^wabek_[a-z]+$/.test(productId) || (basePlanId && !parseGoogleProduct(productId, basePlanId))) {
    return res.status(400).json({ error: 'Unknown product', code: 'iap_unknown_product' })
  }
  try {
    const r = await applyGooglePurchase(supabaseAdmin(), { purchaseToken, verifyingUserId: userId })
    // What Google says wins over what the app sent.
    if (r.state.productId && r.state.productId !== productId) console.warn(`[iap verify] app sent ${productId}, Play says ${r.state.productId}`)
    return res.status(200).json({
      ok: true,
      pending: r.outcome === 'pending',
      plan_id: r.planId,
      status: r.state.status,
      expires_at: r.state.expiresAt ? new Date(r.state.expiresAt).toISOString() : null,
      environment: r.state.test ? 'Sandbox' : 'Production',
    })
  } catch (e) {
    if (e instanceof GooglePlayError) return res.status(e.status).json({ error: e.message, code: e.status === 409 ? e.code : e.status === 503 ? e.code : 'iap_rejected' })
    console.error('[iap verify android] failed:', e instanceof Error ? e.message : e)
    return res.status(400).json({ error: 'Could not verify the purchase', code: 'iap_rejected' })
  }
}
