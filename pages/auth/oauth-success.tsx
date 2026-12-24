import { useEffect } from 'react'
import { useRouter } from 'next/router'
import { useAuthStore } from '@/lib/store'
import { AuthStatusScreen } from '@/components/auth/AuthParts'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/auth'
import { safeRedirect } from '@/components/auth/session'

// The OAuth callback sets the httpOnly `wabek_token` cookie; this page never
// accepts a token from the URL. It loads the session via the cookie only.
export default function OAuthSuccessPage() {
  const router = useRouter()
  const { t } = useT(messages)

  useEffect(() => {
    if (!router.isReady) return
    // Where the sign-in was started from (e.g. a team invitation); same-site paths only.
    const to = safeRedirect(router.query.redirect)
    try { localStorage.removeItem('wabek_token') } catch {}
    useAuthStore.getState().setToken(null)

    fetch('/api/auth/me', { credentials: 'include' })
      .then(async r => ({ data: r.ok ? await r.json() : null, busy: r.status === 503 }))
      .then(({ data, busy }) => {
        if (busy) return void router.replace(to) // signed in; the dashboard says what is going on
        if (data?.user) {
          useAuthStore.getState().setUser(data.user)
          router.replace(to)
        } else {
          router.replace('/auth/login?error=oauth_failed')
        }
      })
      .catch(() => router.replace('/auth/login?error=oauth_failed'))
  }, [router.isReady])

  return <AuthStatusScreen title={t('st_signing_in')} subtitle={t('st_wait')} />
}
