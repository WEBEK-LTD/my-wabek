// Where customers land after paying an order link (Stripe, Paymob, Moyasar,
// Tabby, Tamara success / cancel URLs, iyzico callback redirect). Seen by the
// account's customers, so it carries no WABEK branding. Language from ?lang=.
// The address says how the provider sent them back, which anybody can type; that
// the money arrived is only said once our record of the payment (?p=) says so.
import { useEffect, useState } from 'react'
import type { GetServerSideProps } from 'next'
import Head from 'next/head'
import { ArrowPathIcon, CheckCircleIcon, ClockIcon, ExclamationCircleIcon, LockClosedIcon } from '@heroicons/react/24/outline'
import { translate } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/commerce/misc'
import { payState } from '@/lib/commerce/pay-state'

type Shown = 'paid' | 'checking' | 'late' | 'failed'
interface Props { shown: Shown; paymentId: string | null; whatsapp: string | null; lang: 'en' | 'ar' | 'fr' | 'tr' }

const EVERY_MS = 3000
const TRIES = 20

export const getServerSideProps: GetServerSideProps<Props> = async ({ query, res }) => {
  res.setHeader('Cache-Control', 'no-store')
  // Providers add their own parameters to our address: Paymob success=false, Moyasar a second status.
  const said = [query.status, query.success].flat().map(v => String(v || '').toLowerCase())
  const refused = !said.includes('success') || said.some(v => ['false', 'failed', 'cancelled', 'canceled', 'declined'].includes(v))
  const p = String(query.p || '')
  const known = await payState(p).catch(() => null)
  const l = String(query.lang || '').slice(0, 2)
  return {
    props: {
      shown: known?.state === 'paid' ? 'paid' : refused || known?.state === 'failed' ? 'failed' : known ? 'checking' : 'late',
      paymentId: known ? p : null,
      whatsapp: known?.whatsapp || null,
      lang: (['en', 'ar', 'fr', 'tr'].includes(l) ? l : 'ar') as Props['lang'],
    },
  }
}

const LOOK = {
  paid: { icon: CheckCircleIcon, tone: 'bg-success-bg text-success', text: 'success' },
  checking: { icon: ArrowPathIcon, tone: 'bg-surface-3 text-brand-ink', text: 'wait' },
  late: { icon: ClockIcon, tone: 'bg-surface-3 text-brand-ink', text: 'late' },
  failed: { icon: ExclamationCircleIcon, tone: 'bg-warning-bg text-warning', text: 'cancel' },
} as const

export default function PayResult({ shown: first, paymentId, whatsapp, lang }: Props) {
  const [shown, setShown] = useState<Shown>(first)
  useEffect(() => {
    if (first !== 'checking' || !paymentId) return
    let tries = 0
    let stop = false
    const ask = async () => {
      const r = await fetch(`/api/commerce/pay-state?p=${paymentId}`).then(x => (x.ok ? x.json() : null)).catch(() => null)
      if (stop) return
      if (r?.state === 'paid' || r?.state === 'failed') return setShown(r.state)
      if (++tries >= TRIES) return setShown('late')
      timer = setTimeout(ask, EVERY_MS)
    }
    let timer = setTimeout(ask, EVERY_MS)
    return () => { stop = true; clearTimeout(timer) }
  }, [first, paymentId])
  const t = (k: keyof typeof messages.en) => translate(messages, lang, k)
  const look = LOOK[shown]
  const Icon = look.icon
  const title = t(`pr_${look.text}_title`)
  return (
    <>
      <Head>
        <title>{title}</title>
        <meta name="robots" content="noindex" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <main dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
        <div role="status" className="w-full max-w-md rounded-panel border border-line bg-surface p-8 text-center shadow-card sm:p-10">
          <span className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ${look.tone}`}>
            <Icon className={shown === 'checking' ? 'h-9 w-9 animate-spin' : 'h-9 w-9'} aria-hidden="true" />
          </span>
          <h1 className="mt-5 text-2xl font-bold text-ink">{title}</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-body">{t(`pr_${look.text}_desc`)}</p>
          {whatsapp && <a href={`https://wa.me/${whatsapp}`} className="mt-7 inline-flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[#25D366] px-6 text-[15px] font-semibold text-[#062326] transition hover:brightness-105">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true"><path d="M17.5 14.4c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.1-.2.3-.8.9-.9 1.1-.2.2-.3.2-.6.1-.3-.1-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.4-.5c.2-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3 2.4 1 2.9.8 3.4.7.5-.1 1.7-.7 2-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.5-.3zM12 21.5c-1.7 0-3.4-.5-4.8-1.3l-.3-.2-3.6.9 1-3.5-.2-.4A9.4 9.4 0 1 1 12 21.5zm0-20.8A11.3 11.3 0 0 0 2.3 17.6L.7 23.3l5.9-1.5A11.3 11.3 0 1 0 12 .7z" /></svg>
            {t('pr_back')}
          </a>}
          <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-muted"><LockClosedIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('pr_powered')}</p>
        </div>
      </main>
    </>
  )
}
