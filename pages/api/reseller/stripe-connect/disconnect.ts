import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getStripe, LIVE_SUB_STATUSES } from '@/lib/stripe'
import { isMissingDbObject } from '@/lib/db-compat'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireOwnerOrRole(req, res)
  if (!user) return

  const db = supabaseAdmin()
  const { data: profile, error: pErr } = await db.from('reseller_profiles').select('stripe_connect_account_id, own_stripe_secret_key').eq('user_id', user.userId).maybeSingle()
  if (pErr) {
    console.error('[stripe-connect/disconnect] lookup failed:', pErr.message)
    return res.status(500).json({ error: 'Could not disconnect Stripe', code: 'server_error' })
  }
  const accountId = profile?.stripe_connect_account_id as string | null | undefined

  if (accountId) {
    // Customers still paying on this account would stop being synced
    // (renewals, cancellations) once it is disconnected.
    const { count, error: cErr } = await db.from('subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('stripe_account_id', accountId)
      .in('status', [...LIVE_SUB_STATUSES])
    if (cErr && !isMissingDbObject(cErr)) console.error('[stripe-connect/disconnect] subscription check failed:', cErr.message)
    if (!cErr && (count || 0) > 0 && req.body?.force !== true) {
      return res.status(409).json({ error: 'Clients still have active subscriptions on this Stripe account.', code: 'connect_has_subscriptions', count })
    }
  }

  // Revoke the platform's access to the connected account. This call is
  // authenticated with the PLATFORM secret key (the SDK sends it).
  let deauthorized = !accountId
  const clientId = process.env.STRIPE_CONNECT_CLIENT_ID
  if (accountId && clientId && process.env.STRIPE_SECRET_KEY) {
    try {
      await getStripe().oauth.deauthorize({ client_id: clientId, stripe_user_id: accountId })
      deauthorized = true
    } catch (e) {
      const err = e as { code?: string; type?: string; message?: string }
      // "This application is not connected to stripe account …": already done.
      if (/not connected/i.test(String(err.message || ''))) {
        deauthorized = true
      } else {
        console.error('[stripe-connect/disconnect] deauthorize failed:', err.message)
      }
    }
  } else if (accountId) {
    console.error('[stripe-connect/disconnect] STRIPE_CONNECT_CLIENT_ID / STRIPE_SECRET_KEY not configured — cannot deauthorize', accountId)
  }

  // Clear from DB. With own Stripe keys saved, the publishable key and the
  // payment method belong to them and are kept.
  const ownKeys = !!profile?.own_stripe_secret_key
  const { error } = await db.from('reseller_profiles').update({
    stripe_connect_account_id: null,
    stripe_connect_access_token: null,
    stripe_connect_refresh_token: null,
    ...(ownKeys ? {} : { own_stripe_publishable_key: null, payment_method: 'platform' }),
    updated_at: new Date().toISOString(),
  }).eq('user_id', user.userId)
  if (error) {
    console.error('[stripe-connect/disconnect] update failed:', error.message)
    return res.status(500).json({ error: 'Could not disconnect Stripe', code: 'server_error' })
  }

  return res.status(200).json({ success: true, deauthorized })
}
