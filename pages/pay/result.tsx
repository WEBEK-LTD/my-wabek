// Where customers land after paying an order link (Stripe, Paymob, Moyasar,
// Tabby, Tamara success / cancel URLs, iyzico callback redirect). Seen by the
// account's customers, so it carries no WABEK branding. Language from ?lang=.
import type { GetServerSideProps } from 'next'
import Head from 'next/head'
import { CheckCircleIcon, ExclamationCircleIcon, LockClosedIcon } from '@heroicons/react/24/outline'
import { translate } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/commerce/misc'

interface Props { status: 'success' | 'cancelled' | 'failed'; lang: 'en' | 'ar' | 'fr' | 'tr' }

export const getServerSideProps: GetServerSideProps<Props> = async ({ query, res }) => {
  res.setHeader('Cache-Control', 'no-store')
  const s = String(query.status || '')
  const l = String(query.lang || '').slice(0, 2)
  return {
    props: {
      status: s === 'success' ? 'success' : s === 'failed' ? 'failed' : 'cancelled',
      lang: (['en', 'ar', 'fr', 'tr'].includes(l) ? l : 'ar') as Props['lang'],
    },
  }
}

export default function PayResult({ status, lang }: Props) {
  const t = (k: keyof typeof messages.en) => translate(messages, lang, k)
  const ok = status === 'success'
  const Icon = ok ? CheckCircleIcon : ExclamationCircleIcon
  const title = ok ? t('pr_success_title') : t('pr_cancel_title')
  return (
    <>
      <Head>
        <title>{title}</title>
        <meta name="robots" content="noindex" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <main dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
        <div className="w-full max-w-md rounded-panel border border-line bg-surface p-8 text-center shadow-card sm:p-10">
          <span className={ok ? 'mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-success-bg text-success' : 'mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-warning-bg text-warning'}>
            <Icon className="h-9 w-9" aria-hidden="true" />
          </span>
          <h1 className="mt-5 text-2xl font-bold text-ink">{title}</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-body">{ok ? t('pr_success_desc') : t('pr_cancel_desc')}</p>
          <a href="https://wa.me/" className="mt-7 inline-flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[#25D366] px-6 text-[15px] font-semibold text-[#062326] transition hover:brightness-105">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true"><path d="M17.5 14.4c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.1-.2.3-.8.9-.9 1.1-.2.2-.3.2-.6.1-.3-.1-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.4-.5c.2-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3 2.4 1 2.9.8 3.4.7.5-.1 1.7-.7 2-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.5-.3zM12 21.5c-1.7 0-3.4-.5-4.8-1.3l-.3-.2-3.6.9 1-3.5-.2-.4A9.4 9.4 0 1 1 12 21.5zm0-20.8A11.3 11.3 0 0 0 2.3 17.6L.7 23.3l5.9-1.5A11.3 11.3 0 1 0 12 .7z" /></svg>
            {t('pr_back')}
          </a>
          <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-muted"><LockClosedIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('pr_powered')}</p>
        </div>
      </main>
    </>
  )
}
