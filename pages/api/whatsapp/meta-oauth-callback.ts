import { NextApiRequest, NextApiResponse } from 'next'
import { platformKeys } from '@/lib/platform-keys'
import { supabaseAdmin } from '@/lib/supabase'
import { verifyToken } from '@/lib/auth'
import { GRAPH_BASE_URL } from '@/lib/whatsapp'
import { consumeMetaOAuthState } from '@/lib/meta-oauth'
import { saveMetaInstance } from '@/lib/meta-instance'

export const config = { maxDuration: 26 }

/** The WABEK account of the wabek_token cookie, and the team member who is signed in to it. */
async function cookieUser(req: NextApiRequest): Promise<{ owner: string; member?: string } | null> {
  const token = req.cookies?.wabek_token
  if (!token) return null
  const p = await verifyToken(token).catch(() => null)
  if (!p?.userId) return null
  try {
    const { data: u } = await supabaseAdmin().from('users').select('sub_account_of').eq('id', p.userId).maybeSingle()
    if (u?.sub_account_of) return { owner: u.sub_account_of, member: p.userId }
  } catch {}
  return { owner: p.userId }
}

// saveMetaInstance() codes → ?error= values the dashboard / Wix setup translate.
const SAVE_ERRORS: Record<string, string> = {
  number_in_use: 'number_in_use',
  PLAN_LIMIT: 'plan_limit',
  missing_phone: 'no_phone',
  meta_lookup_failed: 'no_phone',
  number_not_yours: 'number_not_yours',
  save_failed: 'save_failed',
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const appUrl    = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const { code, error } = req.query

  if (error) return res.redirect(`${appUrl}/dashboard/instances?error=cancelled`)
  if (!code)  return res.redirect(`${appUrl}/dashboard/instances?error=no_code`)

  const { META_APP_ID: appId, META_APP_SECRET: appSecret } = await platformKeys(['META_APP_ID', 'META_APP_SECRET'] as const)
  if (!appId || !appSecret) return res.redirect(`${appUrl}/dashboard/instances?error=not_configured`)

  // Only a stored, unexpired, one-time state is accepted (never a state the
  // browser made up). Dashboard states must also match the logged-in user.
  const state = await consumeMetaOAuthState(req.query.state)
  if (!state) return res.redirect(`${appUrl}/dashboard/instances?error=invalid_state`)
  const userId = state.userId
  const wixInstance = state.source === 'wix' ? (state.wixInstance || '') : ''
  const savedPhoneNumberId = state.phoneNumberId || ''
  const savedWabaId = state.wabaId || ''
  let member: string | undefined
  if (state.source !== 'wix') {
    const signedIn = await cookieUser(req)
    if (!signedIn) return res.redirect(`${appUrl}/auth/login?redirect=/dashboard/instances`)
    if (signedIn.owner !== userId) return res.redirect(`${appUrl}/dashboard/instances?error=invalid_state`)
    member = signedIn.member
  }
  const wixRedirect = (q: string) => `${appUrl}/wix-setup?${q}&instance=${encodeURIComponent(wixInstance)}`
  const fail = (code: string) => res.redirect(wixInstance ? wixRedirect(`error=${code}`) : `${appUrl}/dashboard/instances?error=${code}`)

  console.log(`[META OAuth] userId=${userId} source=${state.source || 'dashboard'} savedPhone=${savedPhoneNumberId} savedWaba=${savedWabaId}`)

  try {
    const redirectUri = `${appUrl}/api/whatsapp/meta-oauth-callback`

    // 1. Exchange code for token
    const tokenRes  = await fetch(`${GRAPH_BASE_URL}/oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&redirect_uri=${encodeURIComponent(redirectUri)}&code=${encodeURIComponent(String(code))}`)
    const tokenData = await tokenRes.json()
    if (!tokenData.access_token) {
      console.error('[META] token exchange failed:', tokenData.error?.message)
      return fail('token_exchange_failed')
    }

    let finalToken = tokenData.access_token

    // 2. Long-lived token
    try {
      const llRes  = await fetch(`${GRAPH_BASE_URL}/oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&fb_exchange_token=${encodeURIComponent(finalToken)}`)
      const llData = await llRes.json()
      if (llData.access_token) finalToken = llData.access_token
    } catch {}

    // 3. No ids from Embedded Signup: look for the WABA the token can manage.
    let wabaId = savedWabaId
    if (!savedPhoneNumberId && !wabaId) {
      try {
        const r = await fetch(`${GRAPH_BASE_URL}/me/whatsapp_business_accounts`, { headers: { Authorization: `Bearer ${finalToken}` } })
        const d = await r.json()
        wabaId = d?.data?.[0]?.id || ''
      } catch {}
      if (!wabaId) {
        try {
          const bizRes  = await fetch(`${GRAPH_BASE_URL}/me/businesses`, { headers: { Authorization: `Bearer ${finalToken}` } })
          const bizData = await bizRes.json()
          const bizId   = bizData?.data?.[0]?.id || ''
          if (bizId) {
            const wabaRes  = await fetch(`${GRAPH_BASE_URL}/${bizId}/owned_whatsapp_business_accounts`, { headers: { Authorization: `Bearer ${finalToken}` } })
            const wabaData = await wabaRes.json()
            wabaId = wabaData?.data?.[0]?.id || ''
          }
        } catch {}
      }
    }

    // 4. Verify with Graph + one account per number + reconnect + webhook subscription.
    const saved = await saveMetaInstance({ userId, actualUserId: member, token: finalToken, phoneNumberId: savedPhoneNumberId, wabaId })
    if (!saved.ok) {
      console.error(`[META] save refused: ${saved.code}`)
      return fail(SAVE_ERRORS[saved.code] || 'save_failed')
    }

    if (wixInstance) return res.redirect(wixRedirect('connected=1'))
    // Not registered yet: the page opens the step that is missing.
    return res.redirect(`${appUrl}/dashboard/instances?${saved.registration ? `reconnect=${saved.instanceId}` : 'success=connected'}`)

  } catch (err: unknown) {
    console.error('[META] callback error:', err)
    return fail('connection_failed')
  }
}
