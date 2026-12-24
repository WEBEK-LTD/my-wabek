import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { ArrowTopRightOnSquareIcon, CheckCircleIcon, StarIcon as StarOutline } from '@heroicons/react/24/outline'
import { StarIcon } from '@heroicons/react/20/solid'
import { Button, Skeleton, Textarea, cn } from '@/components/ui'
import { PublicShell, usePublicT, type PublicBrand, type PublicLang } from '@/components/growth/PublicShell'
import { inkOn } from '@/lib/portal/core'

interface Data { brand: PublicBrand; language: string; name: string | null; rating: number | null; feedback_sent: boolean; route: 'google' | 'feedback' | null; google_url: string | null }
const LANGS = ['en', 'ar', 'fr', 'tr']

// Review request page (/rv/<token>): 1–5 stars → Google (happy) or private feedback (unhappy).
export default function ReviewRequestPage() {
  const router = useRouter()
  const token = String(router.query.token || '')
  const api = `/api/growth/public/review/${encodeURIComponent(token)}`
  const [data, setData] = useState<Data | null>(null)
  const [missing, setMissing] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [error, setError] = useState(false)
  const [hover, setHover] = useState(0)
  const [rating, setRating] = useState(0)
  const [route, setRoute] = useState<'google' | 'feedback' | null>(null)
  const [googleUrl, setGoogleUrl] = useState<string | null>(null)
  const [feedback, setFeedback] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const lang = (LANGS.includes(String(data?.language)) ? data!.language : 'en') as PublicLang
  const { t } = usePublicT(data || typeof navigator === 'undefined' || !LANGS.includes(navigator.language.slice(0, 2)) ? lang : navigator.language.slice(0, 2) as PublicLang)

  useEffect(() => {
    if (!router.isReady) return
    axios.get(api).then(r => {
      setData(r.data)
      if (r.data.rating) { setRating(r.data.rating); setRoute(r.data.route); setGoogleUrl(r.data.google_url); setSent(!!r.data.feedback_sent) }
      void axios.post(api, { action: 'open' }).catch(() => {})
    }).catch(e => (e?.response?.status === 404 ? setMissing(true) : setFailed(true)))
  }, [router.isReady, api, tries])

  const rate = async (n: number) => {
    setRating(n); setBusy(true); setError(false)
    try {
      const r = await axios.post(api, { action: 'rate', rating: n })
      setRoute(r.data.route); setGoogleUrl(r.data.google_url)
    } catch { setError(true) } finally { setBusy(false) }
  }
  const goGoogle = () => {
    void fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'click' }), keepalive: true }).catch(() => {})
    if (googleUrl) window.location.href = googleUrl
  }
  const sendFeedback = async () => {
    setBusy(true); setError(false)
    try { await axios.post(api, { action: 'feedback', feedback }); setSent(true) } catch { setError(true) } finally { setBusy(false) }
  }

  if (!data) {
    // The request's language is not known yet: the reader's own.
    const own = typeof navigator !== 'undefined' ? navigator.language.slice(0, 2) : 'en'
    return (
      <PublicShell brand={null} lang={(missing || failed) && LANGS.includes(own) ? own as PublicLang : 'en'} title="…">
        {missing ? (
          <div className="rounded-panel border border-line bg-surface p-10 text-center shadow-card"><h1 className="text-xl font-bold text-ink">{t('not_found')}</h1><p className="mt-1 text-sm text-muted">{t('not_found_desc')}</p></div>
        ) : failed ? (
          <div className="rounded-panel border border-line bg-surface p-10 text-center shadow-card"><p className="text-sm text-body" role="alert">{t('error')}</p><Button className="mt-4" variant="secondary" onClick={() => { setFailed(false); setTries(n => n + 1) }}>{t('retry')}</Button></div>
        ) : <Skeleton className="h-72 w-full" />}
      </PublicShell>
    )
  }
  const color = /^#[0-9a-f]{6}$/i.test(data.brand.color) ? data.brand.color : '#0B8A92'
  const shown = hover || rating

  return (
    <PublicShell brand={data.brand} lang={lang} title={t('review_q', { company: data.brand.company })}>
      <section className="mx-auto max-w-lg rounded-panel border border-line bg-surface p-6 text-center shadow-card sm:p-10">
        {!route ? (
          <>
            <h1 className="text-2xl font-bold leading-snug text-ink">{t('review_q', { company: data.brand.company })}</h1>
            <p className="mt-2 text-sm text-muted">{t('review_sub')}</p>
            <div role="radiogroup" aria-label={t('review_q', { company: data.brand.company })} className="mt-7 flex justify-center gap-1.5" dir="ltr" onMouseLeave={() => setHover(0)}>
              {/* The icons take no pointer events: one that is replaced while a finger is on it would swallow the tap. */}
              {[1, 2, 3, 4, 5].map(n => (
                <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={t('stars', { n })} disabled={busy}
                  onMouseEnter={() => setHover(n)} onFocus={() => setHover(n)} onBlur={() => setHover(0)} onClick={() => rate(n)}
                  className="rounded-xl p-1 transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal">
                  {n <= shown ? <StarIcon className="pointer-events-none h-11 w-11 text-[#F5B83D] sm:h-12 sm:w-12" aria-hidden="true" /> : <StarOutline className="pointer-events-none h-11 w-11 text-line-strong sm:h-12 sm:w-12" aria-hidden="true" />}
                </button>
              ))}
            </div>
            {error && <p className="mt-4 text-sm text-danger" role="alert">{t('error')}</p>}
          </>
        ) : route === 'google' ? (
          <>
            <CheckCircleIcon className="mx-auto h-14 w-14" style={{ color }} aria-hidden="true" />
            <h1 className="mt-3 text-2xl font-bold text-ink">{data.name ? t('review_thanks', { name: data.name.split(' ')[0] }) : t('review_thanks_plain')}</h1>
            <p className="mt-2 text-sm text-muted">{t('review_google')}</p>
            <Button size="lg" iconEnd={ArrowTopRightOnSquareIcon} onClick={goGoogle} className="mt-6 border-0" style={{ background: color, color: inkOn(color) }}>{t('review_google_btn')}</Button>
          </>
        ) : sent ? (
          <>
            <CheckCircleIcon className="mx-auto h-14 w-14" style={{ color }} aria-hidden="true" />
            <h1 className="mt-3 text-xl font-bold text-ink">{t('review_got_it')}</h1>
            {googleUrl && <button type="button" onClick={goGoogle} className="mt-5 text-xs font-medium text-link underline-offset-2 hover:underline">{t('review_still_google')}</button>}
          </>
        ) : (
          <div className="text-start">
            <h1 className="text-xl font-bold text-ink">{t('review_sorry')}</h1>
            <p className="mt-1 text-sm text-muted">{t('review_tell')}</p>
            <Textarea rows={5} className="mt-4" maxLength={2000} value={feedback} placeholder={t('review_feedback_ph')} aria-label={t('review_feedback_ph')} onChange={e => setFeedback(e.target.value)} />
            <Button fullWidth size="lg" className={cn('mt-4 border-0')} style={{ background: color, color: inkOn(color) }} loading={busy} disabled={!feedback.trim()} onClick={sendFeedback}>{t('review_send')}</Button>
            {error && <p className="mt-3 text-center text-sm text-danger" role="alert">{t('error')}</p>}
            {googleUrl && <p className="mt-4 text-center"><button type="button" onClick={goGoogle} className="text-xs text-muted underline-offset-2 hover:underline">{t('review_still_google')}</button></p>}
          </div>
        )}
      </section>
    </PublicShell>
  )
}
