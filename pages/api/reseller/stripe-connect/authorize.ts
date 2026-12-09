import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { signState } from '@/lib/security'
import { supabaseAdmin } from '@/lib/supabase'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireOwnerOrRole(req, res)
  if (!user) return

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'

  // Stripe Connect is legacy: closed to resellers who have not connected an
  // account yet (they use their own Stripe keys instead). A reseller who is
  // already connected may re-authorise the same account.
  const { data: profile } = await supabaseAdmin().from('reseller_profiles')
    .select('stripe_connect_account_id').eq('user_id', user.userId).maybeSingle()
  if (!profile?.stripe_connect_account_id) {
    return res.redirect(`${appUrl}/dashboard/reseller?tab=settings&error=connect_closed`)
  }

  const clientId = process.env.STRIPE_CONNECT_CLIENT_ID
  if (!clientId) return res.status(500).json({ error: 'Stripe Connect not configured' })
  const redirectUri = `${appUrl}/api/reseller/stripe-connect/callback`

  // Signed, expiring (15 min) state bound to this user. Verified in the callback
  // together with the logged-in session.
  const state = signState({ userId: user.userId, purpose: 'stripe_connect' }, 15 * 60)

  const stripeUrl = new URL('https://connect.stripe.com/oauth/authorize')
  stripeUrl.searchParams.set('response_type', 'code')
  stripeUrl.searchParams.set('client_id', clientId)
  stripeUrl.searchParams.set('scope', 'read_write')
  stripeUrl.searchParams.set('redirect_uri', redirectUri)
  stripeUrl.searchParams.set('state', state)
  // Do NOT set stripe_user[business_type] — that triggers "new account creation"
  // which Stripe flags as suspicious. We only want to CONNECT existing accounts.

  return res.redirect(stripeUrl.toString())
}
