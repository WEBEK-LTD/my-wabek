import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { GRAPH_BASE_URL, toPublicInstance } from '@/lib/whatsapp'
import { createMetaOAuthState, readMetaOAuthState, updateMetaOAuthState, consumeMetaOAuthState } from '@/lib/meta-oauth'
import { checkMetaSignupAllowed, isGraphId, saveMetaInstance } from '@/lib/meta-instance'
import { platformKeys } from '@/lib/platform-keys'

export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'instances')
  if (!user) return

  // ── GET: return App ID + one-time state token ──────────────────
  if (req.method === 'GET') {
    const { META_APP_ID: appId, META_CONFIG_ID: configId } = await platformKeys(['META_APP_ID', 'META_CONFIG_ID'] as const)
    if (!appId) return res.status(500).json({ error: 'META_APP_ID is not configured (Admin → Platform keys)', code: 'meta_not_configured' })

    const limit = await checkMetaSignupAllowed(user.userId)
    if (!limit.allowed) return res.status(403).json({ error: limit.error, code: 'PLAN_LIMIT' })

    const oauthState = await createMetaOAuthState({ userId: user.userId, source: 'dashboard' })
    return res.status(200).json({ appId, configId, oauthState })
  }

  // ── PUT: save phone_number_id + waba_id from Embedded Signup session ──
  // Kept for older dashboards: the current one sends the ids in the POST body.
  if (req.method === 'PUT') {
    const { oauthState, phoneNumberId, wabaId } = req.body || {}
    if (!oauthState) return res.status(400).json({ error: 'oauthState required' })

    const existing = await readMetaOAuthState(oauthState, user.userId)
    if (!existing) return res.status(404).json({ error: 'State not found' })
    await updateMetaOAuthState(oauthState, {
      phoneNumberId: isGraphId(phoneNumberId) ? phoneNumberId : '',
      wabaId: isGraphId(wabaId) ? wabaId : '',
    })
    return res.status(200).json({ success: true })
  }

  // ── POST: exchange code + save instance (from FB.login) ──
  // Only the code-exchange path is accepted: a raw access_token from the
  // browser is never trusted (manual credentials go through POST
  // /api/whatsapp/instances, which verifies them with Graph). The phone /
  // WABA ids come from the WA_EMBEDDED_SIGNUP FINISH event (sent in this
  // body) or the PUT above; saveMetaInstance() only saves the number after
  // Graph confirms this token can access it, and applies the same
  // one-account-per-number and reconnect rules as manual connect.
  if (req.method === 'POST') {
    const { code, oauthState, phone_number_id, waba_id, display_name } = req.body || {}

    const { META_APP_ID: appId, META_APP_SECRET: appSecret } = await platformKeys(['META_APP_ID', 'META_APP_SECRET'] as const)
    if (!appId || !appSecret) return res.status(500).json({ error: 'Meta login is not configured on the server', code: 'meta_not_configured' })
    if (!code || typeof code !== 'string' || code.length > 2048) {
      return res.status(400).json({ error: 'Meta login code required. To connect with your own credentials, use the manual form.', code: 'code_required' })
    }

    // The state must be this user's, unexpired, and is consumed here.
    const state = await consumeMetaOAuthState(oauthState, user.userId)
    if (!state) return res.status(400).json({ error: 'Signup session expired. Please try again.', code: 'state_expired' })

    const phoneNumberId = isGraphId(phone_number_id) ? phone_number_id : (state.phoneNumberId || '')
    const wabaId        = isGraphId(waba_id) ? waba_id : (state.wabaId || '')

    let finalToken = ''
    try {
      // Exchange code — use empty redirect_uri to match FB.login behavior
      const tokenRes  = await fetch(`${GRAPH_BASE_URL}/oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&code=${encodeURIComponent(code)}`)
      const tokenData = await tokenRes.json()
      if (!tokenData.access_token) {
        console.error('[meta-signup] token exchange failed:', tokenData?.error?.message)
        return res.status(400).json({ error: 'Could not complete Meta login. Please try again.', code: 'token_exchange_failed' })
      }
      finalToken = tokenData.access_token

      // Long-lived token
      const llRes  = await fetch(`${GRAPH_BASE_URL}/oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&fb_exchange_token=${encodeURIComponent(finalToken)}`)
      const llData = await llRes.json()
      if (llData.access_token) finalToken = llData.access_token
    } catch (e: any) {
      console.error('[meta-signup] token exchange error:', e?.message)
      return res.status(400).json({ error: 'Could not complete Meta login. Please try again.', code: 'token_exchange_failed' })
    }

    const saved = await saveMetaInstance({
      userId: user.userId, actualUserId: user.actualUserId,
      token: finalToken,
      phoneNumberId,
      wabaId,
      displayName: typeof display_name === 'string' ? display_name : undefined,
    })
    if (!saved.ok) return res.status(saved.status).json({ error: saved.error, code: saved.code })
    return res.status(200).json({
      success: true, reconnected: saved.reconnected, webhook_subscribed: saved.webhookSubscribed, instance: toPublicInstance(saved.instance),
    })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
