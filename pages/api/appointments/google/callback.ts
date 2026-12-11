import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { verifyState } from '@/lib/security'
import { encryptRefreshToken, exchangeCode, pullFromGoogle } from '@/lib/appointments/google'
import { loadSettings } from '@/lib/appointments/server'

// GET /api/appointments/google/callback?code&state — Google OAuth redirect.
// The signed state names the account and staff member (15 min).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const back = (q: string) => res.redirect(302, `/dashboard/appointments/staff?google=${q}`)
  const st = verifyState<{ k?: string; uid?: string; sid?: string }>(req.query.state)
  if (!st || st.k !== 'gcal' || !st.uid || !st.sid) return back('invalid')
  if (req.query.error || typeof req.query.code !== 'string') return back('denied')
  try {
    const db = supabaseAdmin()
    const { data: staff } = await db.from('appointment_staff').select('id, user_id').eq('id', st.sid).eq('user_id', st.uid).maybeSingle()
    if (!staff) return back('invalid')
    const { refreshToken, email } = await exchangeCode(req.query.code)
    const { data: updated } = await db.from('appointment_staff').update({
      google_refresh_token: encryptRefreshToken(st.sid, refreshToken), google_email: email, google_calendar_id: 'primary',
      google_sync_error: null, google_synced_at: null,
    }).eq('id', st.sid).select('id, user_id, google_refresh_token, google_calendar_id').single()
    if (updated) await pullFromGoogle(db, await loadSettings(db, st.uid), updated as never).catch(e => console.error('[appointments] first google pull failed:', e?.message))
    return back('connected')
  } catch (e) {
    console.error('[appointments] google callback failed:', (e as Error)?.message)
    return back('failed')
  }
}
