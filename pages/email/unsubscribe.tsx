import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { CheckCircleIcon, EnvelopeIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { Button, Skeleton } from '@/components/ui'
import { PublicShell, type PublicLang } from '@/components/growth/PublicShell'
import { translate } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/email-footer'

interface Info { company: string; color: string; language: string; email: string; suppressed: boolean }
const LANGS: PublicLang[] = ['en', 'ar', 'fr', 'tr']

// Public unsubscribe page of email marketing (/email/unsubscribe?t=…), in the
// campaign's language with the account's brand. Unsubscribing needs a click
// (mail scanners open links); the List-Unsubscribe one-click POST is separate.
export default function EmailUnsubscribePage() {
  const router = useRouter()
  const token = typeof router.query.t === 'string' ? router.query.t : ''
  const [info, setInfo] = useState<Info | null>(null)
  const [missing, setMissing] = useState(false)
  const [state, setState] = useState<'ask' | 'done' | 'back'>('ask')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const lang = (LANGS.includes(info?.language as PublicLang) ? info!.language : 'en') as PublicLang
  const t = (k: keyof typeof messages.en, v?: Record<string, string>) => translate(messages, lang, k, v)

  useEffect(() => {
    if (!router.isReady) return
    if (!token) { setMissing(true); return }
    axios.get('/api/public/email/unsubscribe', { params: { t: token } })
      .then(r => { setInfo(r.data); if (r.data.suppressed) setState('done') })
      .catch(() => setMissing(true))
  }, [router.isReady, token])

  const act = async (action: 'unsubscribe' | 'resubscribe') => {
    setBusy(true); setError(false)
    try {
      await axios.post('/api/public/email/unsubscribe', { t: token, action })
      setState(action === 'unsubscribe' ? 'done' : 'back')
    } catch { setError(true) } finally { setBusy(false) }
  }

  if (!info) {
    return (
      <PublicShell brand={null} lang="en" title={translate(messages, 'en', 'page_title')}>
        {missing ? (
          <section className="mx-auto max-w-lg rounded-panel border border-line bg-surface p-8 text-center shadow-card sm:p-10">
            <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-warning-bg text-warning"><ExclamationTriangleIcon className="h-6 w-6" aria-hidden="true" /></span>
            <h1 className="text-xl font-bold text-ink">{translate(messages, 'en', 'invalid_title')}</h1>
            <p className="mt-2 text-sm text-muted">{translate(messages, 'en', 'invalid_desc')}</p>
          </section>
        ) : <Skeleton className="mx-auto h-64 w-full max-w-lg" />}
      </PublicShell>
    )
  }

  const vars = { email: info.email, company: info.company || '—' }
  const brand = { company: info.company, logo_url: '', color: info.color }
  return (
    <PublicShell brand={brand} lang={lang} title={t('page_title')}>
      <section className="mx-auto max-w-lg rounded-panel border border-line bg-surface p-6 text-center shadow-card sm:p-10" aria-live="polite">
        {state === 'ask' ? (
          <>
            <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-chip text-chip-ink"><EnvelopeIcon className="h-6 w-6" aria-hidden="true" /></span>
            <h1 className="text-xl font-bold leading-snug text-ink sm:text-2xl">{t('confirm_title')}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted"><bdi>{t('confirm_desc', vars)}</bdi></p>
            <Button className="mt-6 w-full sm:w-auto" size="lg" loading={busy} onClick={() => act('unsubscribe')}>{t('confirm_btn')}</Button>
          </>
        ) : (
          <>
            <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-success-bg text-success"><CheckCircleIcon className="h-6 w-6" aria-hidden="true" /></span>
            <h1 className="text-xl font-bold leading-snug text-ink sm:text-2xl">{state === 'done' ? t('done_title') : t('resubscribed_title')}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted"><bdi>{state === 'done' ? t('done_desc', vars) : t('resubscribed_desc', vars)}</bdi></p>
            {state === 'done' && <Button className="mt-6" variant="secondary" loading={busy} onClick={() => act('resubscribe')}>{t('resubscribe')}</Button>}
          </>
        )}
        {error && <p className="mt-4 text-sm text-danger" role="alert">{t('error')}</p>}
      </section>
    </PublicShell>
  )
}
