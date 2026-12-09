import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { AuthStatusScreen } from '@/components/auth/AuthParts'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/auth'
import type { MessageKey as AuthCopyKey } from '@/locales/auth'

// Supabase sends the browser back here after Google / Facebook / GitHub.
// Sign-in uses PKCE: the ?code= is handed to /api/auth/oauth/callback, which
// can only redeem it with the verifier kept in this browser's HttpOnly cookie
// (set when the sign-in started), then redirects on. Tokens in the URL
// fragment (#access_token, the old implicit flow) are never accepted: they
// can't be tied to the browser that started the sign-in.
export default function OAuthCallbackPage() {
  const router = useRouter()
  const { t } = useT(messages)
  const [status] = useState<AuthCopyKey>('st_completing')

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.substring(1))
    const query = new URLSearchParams(window.location.search)
    // Drop anything sensitive from the address bar / history.
    try { window.history.replaceState(null, '', window.location.pathname) } catch {}

    const error = query.get('error') || hash.get('error')
    if (error) {
      router.replace(`/auth/login?error=${error === 'access_denied' ? 'oauth_cancelled' : 'oauth_failed'}`)
      return
    }
    const code = query.get('code')
    if (code) {
      window.location.replace(`/api/auth/oauth/callback?code=${encodeURIComponent(code)}`)
      return
    }
    router.replace(`/auth/login?error=${hash.get('access_token') ? 'oauth_state' : 'no_code'}`)
  }, [])

  return <AuthStatusScreen title={t(status)} subtitle={t('st_wait')} />
}
