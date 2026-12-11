import { useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import axios from 'axios'
import { CheckBadgeIcon, ExclamationTriangleIcon, NoSymbolIcon, QuestionMarkCircleIcon } from '@heroicons/react/24/outline'
import { Logo, Skeleton, cn } from '@/components/ui'
import { localeFor, translate } from '@/lib/i18n-local'
import { pickText, type LangText } from '@/lib/platform-growth/academy/core'
import messages from '@/locales/dashboard/platform-growth/academy-verify'

type Lang = 'en' | 'ar' | 'fr' | 'tr'
const LANGS: Lang[] = ['en', 'ar', 'fr', 'tr']
const LANG_NAMES: Record<Lang, string> = { en: 'English', ar: 'العربية', fr: 'Français', tr: 'Türkçe' }
interface Cert { serial: string; status: 'valid' | 'revoked'; holder_name: string; company: string | null; issued_at: string; revoked_at: string | null; courses: LangText[] }
type State = { kind: 'loading' } | { kind: 'ok'; cert: Cert } | { kind: 'missing' } | { kind: 'error' }

// Public: anyone (a reseller's client) can check a WABEK Academy certificate.
export default function CertificateVerifyPage() {
  const router = useRouter()
  const serial = String(router.query.serial || '')
  const [lang, setLang] = useState<Lang>('en')
  const [state, setState] = useState<State>({ kind: 'loading' })
  const t = (k: keyof typeof messages.en) => translate(messages, lang, k)
  const dir = lang === 'ar' ? 'rtl' : 'ltr'

  useEffect(() => {
    if (!router.isReady) return
    const q = String(router.query.lang || '')
    const nav = typeof navigator !== 'undefined' ? navigator.language.slice(0, 2) : ''
    setLang((LANGS.includes(q as Lang) ? q : LANGS.includes(nav as Lang) ? nav : 'en') as Lang)
    axios.get(`/api/public/academy/verify/${encodeURIComponent(serial)}`)
      .then(r => setState({ kind: 'ok', cert: r.data.certificate }))
      .catch(e => setState(e?.response?.status === 404 ? { kind: 'missing' } : { kind: 'error' }))
  }, [router.isReady, router.query.lang, serial])

  useEffect(() => {
    const el = document.documentElement
    const prev = { lang: el.lang, dir: el.dir }
    el.lang = lang; el.dir = dir
    return () => { el.lang = prev.lang; el.dir = prev.dir }
  }, [lang, dir])

  const date = (v: string | null) => {
    if (!v) return '—'
    try { return new Intl.DateTimeFormat(localeFor(lang), { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(v)) } catch { return v.slice(0, 10) }
  }
  const cert = state.kind === 'ok' ? state.cert : null
  const tone = cert?.status === 'valid' ? 'success' : cert ? 'danger' : state.kind === 'missing' ? 'warning' : 'neutral'
  const Icon = cert?.status === 'valid' ? CheckBadgeIcon : cert ? NoSymbolIcon : state.kind === 'missing' ? QuestionMarkCircleIcon : ExclamationTriangleIcon

  return (
    <>
      <Head>
        <title>{t('page_title')}</title>
        <meta name="robots" content="noindex, nofollow" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <div dir={dir} lang={lang} className="flex min-h-screen flex-col bg-canvas text-ink">
        <div className="h-1.5 bg-brand-gradient-x" />
        <header className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 py-5 sm:px-6">
          <Logo size={34} href="/" />
          <label className="flex items-center gap-2 text-sm text-muted">
            <span className="sr-only">{t('language')}</span>
            <select value={lang} onChange={e => setLang(e.target.value as Lang)} className="rounded-btn border border-line bg-surface px-2.5 py-1.5 text-sm text-ink">
              {LANGS.map(l => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}
            </select>
          </label>
        </header>
        <main className="mx-auto w-full max-w-2xl flex-1 px-4 pb-12 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-ink">{t('eyebrow')}</p>
          <h1 className="mt-1 text-2xl font-bold text-ink sm:text-3xl">{t('heading')}</h1>
          <section className="mt-6 overflow-hidden rounded-panel border border-line bg-surface shadow-card">
            {state.kind === 'loading' ? <div className="p-6"><Skeleton className="mb-4 h-14 w-full" /><Skeleton lines={4} /></div> : (
              <>
                <div className={cn('flex items-start gap-4 p-6',
                  tone === 'success' && 'bg-success-bg', tone === 'danger' && 'bg-danger-bg', tone === 'warning' && 'bg-warning-bg', tone === 'neutral' && 'bg-surface-2')}>
                  <span className={cn('flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-surface shadow-sm',
                    tone === 'success' && 'text-success', tone === 'danger' && 'text-danger', tone === 'warning' && 'text-warning', tone === 'neutral' && 'text-muted')}>
                    <Icon className="h-7 w-7" aria-hidden="true" />
                  </span>
                  <div role="status">
                    <p className={cn('text-lg font-bold', tone === 'success' && 'text-success', tone === 'danger' && 'text-danger', tone === 'warning' && 'text-warning')}>
                      {cert ? t(cert.status === 'valid' ? 'valid' : 'revoked') : state.kind === 'missing' ? t('not_found') : t('error')}
                    </p>
                    <p className="mt-0.5 text-sm text-body">{cert ? t(cert.status === 'valid' ? 'valid_desc' : 'revoked_desc') : state.kind === 'missing' ? t('not_found_desc') : null}</p>
                  </div>
                </div>
                {cert ? (
                  <dl className="grid gap-x-6 gap-y-4 p-6 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <dt className="text-xs font-medium text-muted">{t('holder')}</dt>
                      <dd className="mt-0.5 text-xl font-bold text-ink"><bdi>{cert.holder_name}</bdi></dd>
                    </div>
                    {cert.company && <div><dt className="text-xs font-medium text-muted">{t('company')}</dt><dd className="mt-0.5 font-medium text-ink"><bdi>{cert.company}</bdi></dd></div>}
                    <div><dt className="text-xs font-medium text-muted">{t('serial')}</dt><dd dir="ltr" className="mt-0.5 text-start font-mono font-semibold text-ink rtl:text-end">{cert.serial}</dd></div>
                    <div><dt className="text-xs font-medium text-muted">{t('issued')}</dt><dd className="mt-0.5 font-medium text-ink">{date(cert.issued_at)}</dd></div>
                    {cert.revoked_at && <div><dt className="text-xs font-medium text-muted">{t('revoked_on')}</dt><dd className="mt-0.5 font-medium text-danger">{date(cert.revoked_at)}</dd></div>}
                    <div className="sm:col-span-2">
                      <dt className="text-xs font-medium text-muted">{t('path')}</dt>
                      {cert.courses.length > 0 && (
                        <dd className="mt-2">
                          <p className="sr-only">{t('courses')}</p>
                          <ul className="flex flex-wrap gap-2">
                            {cert.courses.map((c, i) => <li key={i} className="rounded-full bg-chip px-3 py-1 text-xs font-medium text-chip-ink"><bdi>{pickText(c, lang)}</bdi></li>)}
                          </ul>
                        </dd>
                      )}
                    </div>
                  </dl>
                ) : state.kind === 'missing' && <p dir="ltr" className="px-6 py-4 font-mono text-sm text-muted">{serial.slice(0, 40)}</p>}
              </>
            )}
          </section>
          <p className="mt-6 text-center text-xs leading-relaxed text-muted">{t('footer')}</p>
          <p className="mt-2 text-center"><Link href="/" className="text-sm font-medium text-brand-ink hover:underline">{t('home')}</Link></p>
        </main>
      </div>
    </>
  )
}
