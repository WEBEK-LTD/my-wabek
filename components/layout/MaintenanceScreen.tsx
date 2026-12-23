import { useEffect } from 'react'
import { WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/maintenance'

/** Shown instead of the dashboard while maintenance mode is on. Opens the dashboard again by itself. */
export default function MaintenanceScreen({ dir, onSignOut }: { dir?: 'rtl' | 'ltr'; onSignOut: () => void }) {
  const { t } = useT(messages)
  useEffect(() => {
    const id = setInterval(() => {
      fetch('/api/auth/me', { credentials: 'include' }).then(r => { if (r.status !== 503) window.location.reload() }).catch(() => {})
    }, 30_000)
    return () => clearInterval(id)
  }, [])
  return (
    <main dir={dir} className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-chip text-chip-ink"><WrenchScrewdriverIcon className="h-7 w-7" aria-hidden="true" /></span>
        <h1 className="mt-5 text-2xl font-semibold text-ink">{t('title')}</h1>
        <p className="mt-3 text-body">{t('text')}</p>
        <p className="mt-2 text-sm text-muted">{t('auto')}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button onClick={() => window.location.reload()}>{t('retry')}</Button>
          <Button variant="secondary" href="/status">{t('status')}</Button>
          <Button variant="ghost" onClick={onSignOut}>{t('sign_out')}</Button>
        </div>
      </div>
    </main>
  )
}
