import { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'
import { ALLOWED_OAUTH_PROVIDERS, type OAuthProvider } from '@/lib/auth'
import { knownTimeZone } from '@/lib/timezones'
import { INVITE_CODE_RE } from '@/lib/reseller-invites'
import { OAUTH_STORAGE_KEY, memoryAuthStorage, safeRedirectPath, setOAuthStateCookie } from '@/lib/auth-flows'

// GET /api/auth/oauth/<google|facebook|github>?redirect=/path&invite=CODE&tz=Area/City
// Starts a PKCE sign-in: the code verifier is kept in an HttpOnly cookie of
// this browser (see lib/auth-flows.ts) and Supabase sends the browser back to
// /auth/oauth-callback?code=… which hands the code to /api/auth/oauth/callback.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const { provider } = req.query
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'

  if (typeof provider !== 'string' || !(ALLOWED_OAUTH_PROVIDERS as readonly string[]).includes(provider)) {
    return res.status(400).json({ error: 'Invalid provider' })
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_DATABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!supabaseUrl || !anonKey) {
    return res.status(500).json({ error: 'Supabase not configured' })
  }

  try {
    const mem = memoryAuthStorage()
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
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: provider as OAuthProvider,
      options: {
        // Frontend page that forwards ?code= to /api/auth/oauth/callback.
        redirectTo: `${appUrl}/auth/oauth-callback`,
        skipBrowserRedirect: true,
      },
    })

    const verifier = mem.items[`${OAUTH_STORAGE_KEY}-code-verifier`]
    if (error || !data?.url || !verifier) {
      return res.redirect(`${appUrl}/auth/login?error=oauth_init_failed`)
    }

    setOAuthStateCookie(res, { v: verifier, r: safeRedirectPath(req.query.redirect), p: provider, t: Date.now(),
      ...(typeof req.query.invite === 'string' && INVITE_CODE_RE.test(req.query.invite) ? { i: req.query.invite } : {}),
      ...(knownTimeZone(req.query.tz) ? { z: String(req.query.tz) } : {}),
    })
    return res.redirect(data.url)
  } catch (e) {
    console.error('[oauth/start] error:', e)
    return res.redirect(`${appUrl}/auth/login?error=server_error`)
  }
}
