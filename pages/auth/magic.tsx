import { useEffect } from 'react'
import { useRouter } from 'next/router'
import { useAuthStore } from '@/lib/store'
import { AuthStatusScreen } from '@/components/auth/AuthParts'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/auth'
import { safeRedirect } from '@/components/auth/session'

export default function MagicLogin() {
  const router = useRouter()
  const { t } = useT(messages)

  useEffect(() => {
    if (!router.isReady) return
    const token = router.query.token as string
    // Same-origin relative paths only ("/x", never "//host" or "/\\host").
    const redirect = safeRedirect(router.query.redirect)
    if (!token) { router.replace('/auth/login'); return }

    fetch('/api/auth/magic-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ token }),
    })
      .then(r => r.json())
      .then(d => {
        if (d.requiresOtp && d.userId) {
          // Two-step verification is on: enter the code on the sign-in page.
          const q = new URLSearchParams({ otp: d.userId, m: d.method || '', via: 'magic' })
          if (redirect !== '/dashboard') q.set('redirect', redirect)
          router.replace(`/auth/login?${q.toString()}`)
        } else if (d.success) {
          // The server set the HttpOnly session cookie. Keep only the profile
          // (persisted) — the token itself is never written to storage.
          if (d.user) useAuthStore.getState().setUser(d.user)
          // Full page navigation so the app boots on the new session.
          setTimeout(() => { window.location.href = redirect }, 100)
        } else {
          router.replace('/auth/login?error=invalid_link')
        }
      })
      .catch(() => router.replace('/auth/login'))
  }, [router.isReady, router.query.token])

  return <AuthStatusScreen title={t('st_signing_in')} subtitle={t('st_magic_d')} />
}
