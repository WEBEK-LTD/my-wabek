import { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'
import { ALLOWED_OAUTH_PROVIDERS, findOrCreateOAuthUser, type OAuthProvider, type SupabaseOAuthUser } from '@/lib/auth'
import { finishSocialLogin, sameState, socialClient } from '@/lib/social-login'
import { onSignup } from '@/lib/platform-growth/hooks'
import { applyInvite, findInvite } from '@/lib/reseller-invites'
import { pickLang } from '@/lib/impersonation/policy'
import { knownTimeZone } from '@/lib/timezones'
import { supabaseAdmin } from '@/lib/supabase'
import { OAUTH_STORAGE_KEY, completeSignIn, memoryAuthStorage, requireSecondFactor, setSecondFactorTicket, takeOAuthStateCookie, type OAuthState } from '@/lib/auth-flows'

/** Signed in by the site itself: the state must be the one this browser was given. */
async function fromProvider(appUrl: string, state: OAuthState, code: string, back: unknown): Promise<SupabaseOAuthUser | null> {
  if (!sameState(state.s, back) || !(ALLOWED_OAUTH_PROVIDERS as readonly string[]).includes(state.p)) return null
  const client = await socialClient(state.p as OAuthProvider, appUrl)
  if (!client) return null
  try { return await finishSocialLogin(client, code, state.v) } catch (e) {
    console.error('[oauth/callback]', state.p, (e as Error)?.message)
    return null
  }
}

async function fromSupabase(verifier: string, code: string): Promise<SupabaseOAuthUser | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_DATABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !anonKey) return null

  const mem = memoryAuthStorage({ [`${OAUTH_STORAGE_KEY}-code-verifier`]: verifier })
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
    return null
  }
  return data.user
}

// GET /api/auth/oauth/callback?code=… — finishes the sign-in started by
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
    const who = state.s ? await fromProvider(appUrl, state, code, req.query.state) : await fromSupabase(state.v, code)
    if (!who) return fail('oauth_failed')

    // Only a new account uses the invitation it was opened with.
    const db = supabaseAdmin()
    const { invite } = state.i ? await findInvite(db, state.i) : { invite: null }
    const result = await findOrCreateOAuthUser(who, {
      referredBy: invite?.reseller_id || null,
      language: pickLang(req.cookies?.wabek_lang, req.headers['accept-language']),
      timezone: knownTimeZone(state.z),
    })
    if (!result.ok) return fail(result.code)
    if (result.created) {
      const invited = !!invite && await applyInvite(db, invite, result.user.id)
      await onSignup(req, { id: result.user.id, email: result.user.email, referred_by: (invited && invite?.reseller_id) || null }) // platform growth: affiliate + trial
    }

    // Same two-step verification as a password sign-in: the code is entered
    // on the sign-in page, then /api/auth/verify-otp issues the session.
    const second = await requireSecondFactor(req, result.user)
    if (second) {
      if (second.status !== 200) return fail(String(second.body.code || 'server_error'))
      setSecondFactorTicket(res, result.user.id)
      const q = new URLSearchParams({ otp: result.user.id, m: String(second.body.method || ''), via: state.p })
      if (state.r !== '/dashboard') q.set('redirect', state.r)
      return res.redirect(`${appUrl}/auth/login?${q.toString()}`)
    }

    // Session goes in the httpOnly cookie only — never in the URL.
    await completeSignIn(req, res, result.user, 'login_oauth')
    // New accounts start in the setup guide, like after signing up by email.
    const to = result.created && state.r === '/dashboard' ? '/dashboard/setup' : state.r
    return res.redirect(`${appUrl}/auth/oauth-success${to !== '/dashboard' ? `?redirect=${encodeURIComponent(to)}` : ''}`)
  } catch (e) {
    console.error('[oauth/callback] error:', e)
    return fail('server_error')
  }
}
