import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getAuthUser } from '@/lib/auth'
import { verifyState } from '@/lib/security'
import { v4 as uuidv4 } from 'uuid'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const { code, state, error: stripeError } = req.query
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'

  if (stripeError) {
    return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=stripe_denied`)
  }

  if (typeof code !== 'string' || !code || typeof state !== 'string' || !state) {
    return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=invalid_callback`)
  }

  // State must be our signed, unexpired state AND match the logged-in owner.
  const decoded = verifyState<{ userId?: string; purpose?: string }>(state)
  if (!decoded?.userId || decoded.purpose !== 'stripe_connect') {
    return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=expired`)
  }
  const auth = await getAuthUser(req)
  if (!auth.ok || auth.payload.actualUserId || auth.payload.userId !== decoded.userId) {
    return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=invalid_state`)
  }
  const userId = decoded.userId

  try {
    // Exchange code for access token
    const tokenRes = await fetch('https://connect.stripe.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_secret: process.env.STRIPE_SECRET_KEY!,
      }),
    })

    const tokenData = await tokenRes.json()

    if (tokenData.error || !tokenData.stripe_user_id) {
      console.error('Stripe Connect error:', tokenData.error, tokenData.error_description)
      return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=stripe_error`)
    }

    // Only the account id is kept: the platform acts on the connected account
    // with its own secret key + the Stripe-Account header, so the OAuth
    // access / refresh tokens are not needed and are never stored. (The
    // publishable key is not stored either: own_stripe_publishable_key belongs
    // to the reseller's own keys, lib/reseller-stripe.ts.)
    const {
      stripe_user_id,       // Their Stripe account ID e.g. acct_xxx
    } = tokenData

    const db = supabaseAdmin()

    // Stripe Connect is legacy and closed to new resellers: only an already
    // connected reseller may re-authorise the SAME account.
    const { data: current } = await db.from('reseller_profiles').select('stripe_connect_account_id').eq('user_id', userId).maybeSingle()
    if (!current?.stripe_connect_account_id || current.stripe_connect_account_id !== stripe_user_id) {
      return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=connect_closed`)
    }

    // An account can only be connected to one reseller.
    const { data: other } = await db.from('reseller_profiles').select('user_id')
      .eq('stripe_connect_account_id', stripe_user_id).neq('user_id', userId).limit(1)
    if (other?.length) return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=stripe_error`)

    // Save to reseller profile (keep the existing row id if there is one)
    const { data: existing } = await db.from('reseller_profiles').select('id').eq('user_id', userId).maybeSingle()
    const { error: saveErr } = await db.from('reseller_profiles').upsert({
      id: existing?.id || uuidv4(),
      user_id: userId,
      payment_method: 'stripe_own',
      stripe_connect_account_id: stripe_user_id,
      stripe_connect_access_token: null,
      stripe_connect_refresh_token: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    if (saveErr) {
      console.error('Stripe Connect callback save failed:', saveErr.message)
      return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=server_error`)
    }

    return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&success=stripe_connected`)
  } catch (e) {
    console.error('Stripe Connect callback error:', e)
    return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=server_error`)
  }
}
