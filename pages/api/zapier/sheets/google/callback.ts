import type { NextApiRequest, NextApiResponse } from 'next'
import { verifyState } from '@/lib/security'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth'
import { exchangeSheetsCode, saveConnection, sealCredentials } from '@/lib/automation-hooks/sheets'
import { hasChFeature } from '@/lib/channels/plan'

// GET /api/zapier/sheets/google/callback?code&state — Google redirects here after consent.
// The signed state names the account; the signed-in session must be the same account.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const back = (q: string) => res.redirect(302, `/dashboard/zapier?sheets=${q}`)
  if (req.method !== 'GET') return res.status(405).end()
  const st = verifyState<{ k?: string; u?: string; a?: string }>(req.query.state)
  if (!st || st.k !== 'gsheets' || !st.u) return back('state')
  if (typeof req.query.error === 'string') return back('denied')
  const code = typeof req.query.code === 'string' ? req.query.code : ''
  if (!code) return back('denied')
  const user = await requireAuth(req, res)
  if (!user) return
  if (user.userId !== st.u) return back('state')
  if (!(await hasChFeature(st.u, 'allow_google_sheets'))) return back('plan')
  try {
    const { refreshToken, email } = await exchangeSheetsCode(code)
    await saveConnection(supabaseAdmin(), st.u, st.a || st.u, 'oauth', email, sealCredentials(st.u, 'oauth', refreshToken))
    return back('connected')
  } catch (e) {
    console.error('[sheets] google callback failed:', (e as Error)?.message)
    return back('failed')
  }
}
