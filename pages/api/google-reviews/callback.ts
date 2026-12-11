import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { verifyState } from '@/lib/security'
import { hasChFeature } from '@/lib/channels/plan'
import { exchangeCode, forgetToken, sealRefreshToken } from '@/lib/google-reviews/google'
import { reviewsStateUser } from '@/lib/google-reviews/core'

// GET /api/google-reviews/callback?code&state — Google OAuth redirect.
// The signed state names the account (15 min). The location is picked next on the page.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const back = (q: string) => res.redirect(302, `/dashboard/google-reviews?google=${q}`)
  const uid = reviewsStateUser(verifyState(req.query.state))
  if (!uid) return back('invalid')
  const st = { uid }
  if (req.query.error || typeof req.query.code !== 'string') return back('denied')
  if (!(await hasChFeature(st.uid, 'allow_google_reviews'))) return back('plan')
  try {
    const { refreshToken, email } = await exchangeCode(req.query.code)
    const now = new Date().toISOString()
    const db = supabaseAdmin()
    const { data: prev } = await db.from('google_review_connections').select('account_name, location_name').eq('user_id', st.uid).maybeSingle()
    const { error } = await db.from('google_review_connections').upsert({
      user_id: st.uid, refresh_token: sealRefreshToken(st.uid, refreshToken), google_email: email,
      connected_at: now, last_sync_error: null, updated_at: now,
      // Reconnecting keeps the chosen location; a first connection picks one next.
      ...(prev ? {} : { account_name: null, location_name: null }),
    }, { onConflict: 'user_id' })
    if (error) throw error
    forgetToken(st.uid)
    return back(prev?.location_name ? 'connected' : 'pick')
  } catch (e) {
    console.error('[google-reviews] callback failed:', (e as Error)?.message)
    return back('failed')
  }
}
