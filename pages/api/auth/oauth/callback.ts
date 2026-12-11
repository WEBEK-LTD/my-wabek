import { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'
import { findOrCreateOAuthUser } from '@/lib/auth'
import { onSignup } from '@/lib/platform-growth/hooks'
import { OAUTH_STORAGE_KEY, completeSignIn, memoryAuthStorage, requireSecondFactor, takeOAuthStateCookie } from '@/lib/auth-flows'

// GET /api/auth/oauth/callback?code=… — finishes the PKCE sign-in started by
// /api/auth/oauth/<provider> in THIS browser (the verifier is in its cookie).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const { code, error } = req.query
  const state = takeOAuthStateCookie(req, res)
  const fail = (c: string) => res.redirect(`${appUrl}/auth/login?error=${encodeURIComponent(c)}${state && state.r !== '/dashboard' ? `&redirect=${encodeURIComponent(state.r)}` : ''}`)

  if (error) return fail('oauth_cancelled')
  if (typeof code !== 'string' || !code || code.length > 1024) return fail('no_code')
  // No verifier → this browser didn't start this sign-in (or it took over 10 minutes).
  if (!state) return fail('oauth_state')

  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_DATABASE_URL
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!supabaseUrl || !anonKey) return fail('server_error')

    const mem = memoryAuthStorage({ [`${OAUTH_STORAGE_KEY}-code-verifier`]: state.v })
    const supabase = createClient(supabaseUrl, anonKey, {
      auth: {
        flowType: 'pkce',
        storageKey: OAUTH_STORAGE_KEY,
        storage: mem.storage,
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })
    const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code)
    if (exchangeError || !data?.user) {
      console.error('[oauth/callback] code exchange failed:', exchangeError?.message)
      return fail('oauth_failed')
    }

    const result = await findOrCreateOAuthUser(data.user)
    if (!result.ok) return fail(result.code)
    if (result.created) await onSignup(req, { id: result.user.id, email: result.user.email }) // platform growth: affiliate + trial

    // Same two-step verification as a password sign-in: the code is entered
    // on the sign-in page, then /api/auth/verify-otp issues the session.
    const second = await requireSecondFactor(req, result.user)
    if (second) {
      if (second.status !== 200) return fail(String(second.body.code || 'server_error'))
      const q = new URLSearchParams({ otp: result.user.id, m: String(second.body.method || ''), via: state.p })
      if (state.r !== '/dashboard') q.set('redirect', state.r)
      return res.redirect(`${appUrl}/auth/login?${q.toString()}`)
    }

    // Session goes in the httpOnly cookie only — never in the URL.
    await completeSignIn(req, res, result.user, 'login_oauth')
    return res.redirect(`${appUrl}/auth/oauth-success${state.r !== '/dashboard' ? `?redirect=${encodeURIComponent(state.r)}` : ''}`)
  } catch (e) {
    console.error('[oauth/callback] error:', e)
    return fail('server_error')
  }
}
