import { useEffect, useState } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import axios from 'axios'
import { CheckCircleIcon, ExclamationTriangleIcon, XCircleIcon, ShoppingBagIcon } from '@heroicons/react/24/outline'
import { Button, Logo, Skeleton, cn } from '@/components/ui'
import { localeFor, translate } from '@/lib/i18n-local'
import { useTranslation } from '@/hooks/useTranslation'
import messages from '@/locales/dashboard/crm-integrations/order-confirm'

type Key = keyof typeof messages.en
interface Info {
  store: string
  lang: string
  order: { number: string; total?: { amount: number; currency: string }; items: { name: string; quantity: number }[]; customer: string; stage: string | null; decision: 'confirm' | 'cancel' | null }
}

/**
 * Public page behind the WhatsApp cash-on-delivery link: the customer
 * confirms or cancels the order; WABEK updates the store. Shown in the
 * store's message language (not the visitor's UI setting).
 */
export default function OrderConfirmPage() {
  const router = useRouter()
  const { lang: uiLang } = useTranslation()
  const token = String(router.query.token || '')
  const [info, setInfo] = useState<Info | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading')
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!token) return
    axios.get(`/api/integrations/cod/${encodeURIComponent(token)}`)
      .then(r => { setInfo(r.data); setState('ready') })
      .catch(e => setState(e?.response?.status === 404 ? 'not_found' : 'error'))
  }, [token])

  const lang = info?.lang || uiLang || 'ar'
  const t = (k: Key, v?: Record<string, string | number>) => translate(messages, lang, k, v)
  const dir = lang === 'ar' ? 'rtl' : 'ltr'

  const decide = async (decision: 'confirm' | 'cancel') => {
    setBusy(decision); setFailed(false)
    try {
      await axios.post(`/api/integrations/cod/${encodeURIComponent(token)}`, { decision })
      setInfo(i => (i ? { ...i, order: { ...i.order, decision } } : i))
    } catch { setFailed(true) }
    finally { setBusy(null) }
  }

  const total = info?.order.total?.amount !== undefined
    ? (() => { try { return new Intl.NumberFormat(localeFor(lang), { style: 'currency', currency: info.order.total!.currency || 'USD' }).format(info.order.total!.amount) } catch { return `${info.order.total!.amount} ${info.order.total!.currency}` } })()
    : ''
  const decision = info?.order.decision
  const locked = !decision && ['shipped', 'delivered', 'cancelled', 'refunded'].includes(String(info?.order.stage))

  return (
    <div lang={lang} dir={dir} className="min-h-screen bg-canvas px-4 py-10 text-ink sm:py-16">
      <Head>
        <title>{info ? t('title_store', { store: info.store }) : t('title')}</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <main className="mx-auto w-full max-w-md">
        <div className="overflow-hidden rounded-panel border border-line bg-surface shadow-card">
          <div className="relative bg-deep-hero px-6 py-6 text-deep-ink">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C]"><ShoppingBagIcon className="h-6 w-6" aria-hidden="true" /></span>
              <div className="min-w-0">
                <p className="text-xs text-deep-muted">{t('eyebrow')}</p>
                <h1 className="truncate text-lg font-bold text-deep-ink" dir="auto">{info?.store || (state === 'loading' ? '' : t('title'))}</h1>
              </div>
            </div>
          </div>
          <div className="space-y-5 p-6">
            {state === 'loading' && <div className="space-y-3"><Skeleton className="h-6 w-40" /><Skeleton lines={3} /><Skeleton className="h-11 w-full" /></div>}
            {(state === 'not_found' || state === 'error') && (
              <div className="py-6 text-center">
                <ExclamationTriangleIcon className="mx-auto h-10 w-10 text-warning" aria-hidden="true" />
                <p className="mt-3 font-semibold">{state === 'not_found' ? t('not_found') : t('error')}</p>
                <p className="mt-1 text-sm text-muted">{state === 'not_found' ? t('not_found_desc') : t('error_desc')}</p>
              </div>
            )}
            {state === 'ready' && info && (
              <>
                <div>
                  <p className="text-sm text-muted">{info.order.customer ? t('hello', { name: info.order.customer }) : t('hello_generic')}</p>
                  <p className="mt-1 text-base font-semibold">{t('order', { number: info.order.number })}</p>
                </div>
                <div className="rounded-card border border-line bg-surface-2">
                  <ul className="divide-y divide-line-soft">
                    {info.order.items.map((it, i) => (
                      <li key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                        <span className="min-w-0 truncate" dir="auto">{it.name}</span>
                        <span className="shrink-0 tabular text-muted">×{it.quantity}</span>
                      </li>
                    ))}
                  </ul>
                  {total && (
                    <div className="flex items-center justify-between border-t border-line px-4 py-3">
                      <span className="text-sm text-muted">{t('total_cod')}</span>
                      <span className="font-bold tabular">{total}</span>
                    </div>
                  )}
                </div>
                {decision ? (
                  <div className={cn('flex items-start gap-3 rounded-card p-4', decision === 'confirm' ? 'bg-success-bg text-success' : 'bg-surface-3 text-ink')}>
                    {decision === 'confirm' ? <CheckCircleIcon className="h-6 w-6 shrink-0" aria-hidden="true" /> : <XCircleIcon className="h-6 w-6 shrink-0" aria-hidden="true" />}
                    <div>
                      <p className="font-semibold">{decision === 'confirm' ? t('confirmed') : t('cancelled')}</p>
                      <p className="mt-0.5 text-sm opacity-90">{decision === 'confirm' ? t('confirmed_desc') : t('cancelled_desc')}</p>
                    </div>
                  </div>
                ) : locked ? (
                  <p className="rounded-card bg-surface-3 p-4 text-sm">{t('locked')}</p>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-sm text-body">{t('question')}</p>
                    <Button fullWidth size="lg" icon={CheckCircleIcon} loading={busy === 'confirm'} disabled={!!busy} onClick={() => decide('confirm')}>{t('confirm')}</Button>
                    <Button fullWidth size="lg" variant="secondary" icon={XCircleIcon} loading={busy === 'cancel'} disabled={!!busy} onClick={() => decide('cancel')}>{t('cancel')}</Button>
                    {failed && <p role="alert" className="text-center text-sm text-danger">{t('error')}</p>}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        <p className="mt-6 flex items-center justify-center gap-2 text-xs text-muted">{t('powered')} <Logo size={18} wordmark /></p>
      </main>
    </div>
  )
}
