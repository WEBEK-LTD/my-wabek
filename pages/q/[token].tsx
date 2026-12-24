import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { ArrowDownTrayIcon, CheckCircleIcon, ClockIcon, DocumentTextIcon, ExclamationTriangleIcon, XCircleIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal, Skeleton, Textarea, cn } from '@/components/ui'
import { PublicShell, usePublicT, type PublicBrand, type PublicLang } from '@/components/growth/PublicShell'
import { inkOn } from '@/lib/portal/core'

interface PublicQuote {
  number: string; title: string | null; language: PublicLang; currency: string
  customer_name: string | null; customer_company: string | null; customer_phone: string | null; customer_email: string | null
  items: Array<{ name: string; description: string; qty: number; unit_price: number; discount_pct: number; tax_pct: number; net: number }>
  discount_type: 'none' | 'percent' | 'fixed'; discount_value: number; subtotal: number; discount_total: number; tax_total: number; total: number
  valid_until: string | null; terms: string | null; notes: string | null; status: 'sent' | 'viewed' | 'accepted' | 'declined' | 'expired'
  sent_at: string | null; created_at: string; accepted_at: string | null; declined_at: string | null; decision_name: string | null
}

const PING_EVERY = 15

export default function PublicQuotePage() {
  const router = useRouter()
  const token = String(router.query.token || '')
  const preview = router.query.preview === '1'
  const [data, setData] = useState<{ brand: PublicBrand; quote: PublicQuote; version?: string } | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading')
  const [dialog, setDialog] = useState<'accept' | 'decline' | null>(null)
  const [name, setName] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [changed, setChanged] = useState(false)
  const [done, setDone] = useState<'accept' | 'decline' | null>(null)
  const viewId = useRef<string | null>(null)
  const visibleSeconds = useRef(0)

  // Until the quote is there: the language of the browser, known only after the first render.
  const [own, setOwn] = useState<PublicLang>('en')
  useEffect(() => { setOwn((['ar', 'fr', 'tr'] as const).find(l => navigator.language?.startsWith(l)) || 'en') }, [])
  const lang: PublicLang = data?.quote.language || own
  const { t, money, date, num } = usePublicT(lang)
  const api = `/api/growth/public/quote/${encodeURIComponent(token)}`

  useEffect(() => {
    if (!router.isReady) return
    axios.get(api).then(r => { setData(r.data); setState('ready'); setName(r.data.quote.customer_name || '') }).catch(() => setState('missing'))
  }, [router.isReady, api])

  // Open + time on page (only while the tab is visible). Not counted in the owner's preview.
  useEffect(() => {
    if (state !== 'ready' || preview) return
    let alive = true
    axios.post(api, { action: 'view' }).then(r => { if (alive) viewId.current = r.data.view_id || null }).catch(() => {})
    const tick = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      visibleSeconds.current += 1
      if (visibleSeconds.current % PING_EVERY === 0 && viewId.current) {
        void fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'view', view_id: viewId.current, seconds: visibleSeconds.current }), keepalive: true }).catch(() => {})
      }
    }, 1000)
    const flush = () => {
      if (document.visibilityState === 'hidden' && viewId.current && visibleSeconds.current > 0) {
        void fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'view', view_id: viewId.current, seconds: visibleSeconds.current }), keepalive: true }).catch(() => {})
      }
    }
    document.addEventListener('visibilitychange', flush)
    return () => { alive = false; clearInterval(tick); document.removeEventListener('visibilitychange', flush) }
  }, [state, preview, api])

  const decide = async (decision: 'accept' | 'decline') => {
    setBusy(true); setError('')
    try {
      await axios.post(api, { action: decision, name, reason, version: data?.version })
      setDone(decision); setDialog(null); setChanged(false)
      const r = await axios.get(api); setData(r.data)
    } catch (e) {
      // Expired, answered or changed in the meantime: show the quote as it is now.
      const refused = axios.isAxiosError(e) && e.response?.status === 409 ? String(e.response.data?.code) : ''
      const now = refused ? await axios.get(api).catch(() => null) : null
      if (now) {
        setData(now.data); setDialog(null); setChanged(refused === 'quote_changed')
        window.scrollTo({ top: 0, behavior: 'smooth' })
      } else setError(t('error'))
    } finally { setBusy(false) }
  }

  if (state !== 'ready' || !data) {
    return (
      <PublicShell brand={null} lang={lang} title={state === 'missing' ? t('not_found') : t('quote')}>
        {state === 'loading' ? (
          <div className="flex flex-col gap-4"><Skeleton className="h-28 w-full" /><Skeleton className="h-72 w-full" /></div>
        ) : (
          <div className="rounded-panel border border-line bg-surface p-10 text-center shadow-card">
            <DocumentTextIcon className="mx-auto h-10 w-10 text-muted" aria-hidden="true" />
            <h1 className="mt-3 text-xl font-bold text-ink">{t('not_found')}</h1>
            <p className="mt-1 text-sm text-muted">{t('not_found_desc')}</p>
          </div>
        )}
      </PublicShell>
    )
  }

  const { brand, quote: q } = data
  const open = q.status === 'sent' || q.status === 'viewed'
  const color = /^#[0-9a-f]{6}$/i.test(brand.color) ? brand.color : '#0B8A92'
  const pdfUrl = `${api}/pdf`

  return (
    <PublicShell brand={brand} lang={lang} title={`${t('quote')} ${q.number} · ${brand.company}`}>
      <div className="flex flex-col gap-5">
        {/* Status banners */}
        {changed && open && (
          <div role="alert" className="flex items-start gap-3 rounded-card bg-warning-bg p-4 text-warning"><ExclamationTriangleIcon className="h-6 w-6 shrink-0" aria-hidden="true" />
            <p className="text-sm font-medium">{t('quote_changed', { company: brand.company })}</p></div>
        )}
        {(done === 'accept' || q.status === 'accepted') && (
          <div role="status" className="flex items-start gap-3 rounded-card bg-success-bg p-4 text-success"><CheckCircleIcon className="h-6 w-6 shrink-0" aria-hidden="true" />
            <p className="text-sm font-medium">{done === 'accept' ? t('thanks_accept', { company: brand.company }) : t('accepted_banner', { date: date(q.accepted_at), company: brand.company })}</p></div>
        )}
        {(done === 'decline' || q.status === 'declined') && (
          <div role="status" className="flex items-start gap-3 rounded-card bg-surface-3 p-4 text-ink"><XCircleIcon className="h-6 w-6 shrink-0 text-muted" aria-hidden="true" />
            <p className="text-sm font-medium">{done === 'decline' ? t('thanks_decline') : t('declined_banner', { date: date(q.declined_at) })}</p></div>
        )}
        {q.status === 'expired' && (
          <div role="status" className="flex items-start gap-3 rounded-card bg-warning-bg p-4 text-warning"><ClockIcon className="h-6 w-6 shrink-0" aria-hidden="true" />
            <p className="text-sm font-medium">{t('expired_banner', { date: date(q.valid_until), company: brand.company })}</p></div>
        )}

        <article className="overflow-hidden rounded-panel border border-line bg-surface shadow-card">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line-soft p-5 sm:p-7">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider" style={{ color }}>{t('quote')}</p>
              <h1 className="mt-1 text-2xl font-bold text-ink sm:text-3xl" dir="ltr">{q.number}</h1>
              {q.title && <p className="mt-1 text-base text-body">{q.title}</p>}
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
              <dt className="text-muted">{t('date')}</dt><dd className="font-medium text-ink">{date(q.sent_at || q.created_at)}</dd>
              <dt className="text-muted">{t('valid_until')}</dt><dd className="font-medium text-ink">{date(q.valid_until)}</dd>
            </dl>
          </div>

          <div className="grid gap-5 border-b border-line-soft p-5 sm:grid-cols-2 sm:p-7">
            <div>
              <p className="text-xs text-muted">{t('prepared_for')}</p>
              <p className="mt-1 font-semibold text-ink">{q.customer_name || q.customer_company || '—'}</p>
              {q.customer_name && q.customer_company && <p className="text-sm text-body">{q.customer_company}</p>}
              {q.customer_email && <p className="text-sm text-muted"><bdi dir="ltr">{q.customer_email}</bdi></p>}
            </div>
            <div className="text-sm text-muted sm:text-end">
              <p className="font-semibold text-ink">{brand.company}</p>
              {brand.address && <p className="whitespace-pre-line">{brand.address}</p>}
              {brand.phone && <p><bdi dir="ltr">{brand.phone}</bdi></p>}
              {brand.email && <p><bdi dir="ltr">{brand.email}</bdi></p>}
            </div>
          </div>

          {/* Items: table on wide screens, cards on phones */}
          <div className="p-5 sm:p-7">
            <table className="hidden w-full text-sm sm:table">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="pb-2 text-start font-medium">{t('item')}</th>
                  <th className="pb-2 text-end font-medium">{t('qty')}</th>
                  <th className="pb-2 text-end font-medium">{t('unit_price')}</th>
                  <th className="pb-2 text-end font-medium">{t('tax')}</th>
                  <th className="pb-2 text-end font-medium">{t('amount')}</th>
                </tr>
              </thead>
              <tbody>
                {q.items.map((it, i) => (
                  <tr key={i} className="border-b border-line-soft align-top">
                    <td className="py-3 pe-3"><p className="font-medium text-ink">{it.name}</p>{it.description && <p className="text-xs text-muted">{it.description}</p>}{it.discount_pct > 0 && <p className="text-xs" style={{ color }}>{t('line_discount', { n: num(it.discount_pct) })}</p>}</td>
                    <td className="tabular py-3 text-end">{num(it.qty)}</td>
                    <td className="tabular py-3 text-end">{money(it.unit_price, q.currency)}</td>
                    <td className="tabular py-3 text-end text-muted">{it.tax_pct ? `${num(it.tax_pct)}%` : '—'}</td>
                    <td className="tabular py-3 text-end font-semibold text-ink">{money(it.net, q.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="flex flex-col gap-3 sm:hidden">
              {q.items.map((it, i) => (
                <li key={i} className="rounded-xl bg-surface-2 p-3">
                  <div className="flex justify-between gap-3"><p className="font-medium text-ink">{it.name}</p><p className="tabular shrink-0 font-semibold text-ink">{money(it.net, q.currency)}</p></div>
                  {it.description && <p className="mt-0.5 text-xs text-muted">{it.description}</p>}
                  <p className="tabular mt-1 text-xs text-muted">{num(it.qty)} × {money(it.unit_price, q.currency)}{it.tax_pct ? ` · ${t('tax')} ${num(it.tax_pct)}%` : ''}{it.discount_pct ? ` · ${t('line_discount', { n: num(it.discount_pct) })}` : ''}</p>
                </li>
              ))}
            </ul>

            <dl className="ms-auto mt-5 flex w-full max-w-xs flex-col gap-2 text-sm">
              <div className="flex justify-between"><dt className="text-muted">{t('subtotal')}</dt><dd className="tabular">{money(q.subtotal, q.currency)}</dd></div>
              {q.discount_total > 0 && <div className="flex justify-between"><dt className="text-muted">{t('discount')}{q.discount_type === 'percent' ? ` (${num(q.discount_value)}%)` : ''}</dt><dd className="tabular">{money(-q.discount_total, q.currency)}</dd></div>}
              {q.tax_total > 0 && <div className="flex justify-between"><dt className="text-muted">{t('tax')}</dt><dd className="tabular">{money(q.tax_total, q.currency)}</dd></div>}
              <div className="mt-1 flex items-baseline justify-between rounded-xl px-3 py-2.5" style={{ background: color, color: inkOn(color) }}>
                <dt className="font-semibold">{t('total')}</dt><dd className="tabular text-xl font-bold">{money(q.total, q.currency)}</dd>
              </div>
            </dl>
          </div>

          {(q.terms || q.notes) && (
            <div className="grid gap-5 border-t border-line-soft p-5 sm:p-7">
              {q.terms && <div><h2 className="text-sm font-semibold text-ink">{t('terms')}</h2><p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-muted">{q.terms}</p></div>}
              {q.notes && <div><h2 className="text-sm font-semibold text-ink">{t('notes')}</h2><p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-muted">{q.notes}</p></div>}
            </div>
          )}
        </article>

        {/* Actions */}
        <div className={cn('flex flex-col-reverse gap-3 sm:flex-row sm:items-center', open ? 'sm:justify-between' : 'sm:justify-center')}>
          <Button variant="secondary" icon={ArrowDownTrayIcon} href={pdfUrl} external>{t('download')}</Button>
          {open && !done && (
            <div className="flex flex-col-reverse gap-3 sm:flex-row">
              <Button variant="ghost" onClick={() => { setError(''); setDialog('decline') }}>{t('decline')}</Button>
              <Button size="lg" icon={CheckCircleIcon} onClick={() => { setError(''); setDialog('accept') }} className="border-0" style={{ background: color, color: inkOn(color) }}>{t('accept')}</Button>
            </div>
          )}
        </div>
      </div>

      <div dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <Modal open={dialog === 'accept'} onClose={() => setDialog(null)} icon={CheckCircleIcon} title={t('accept_title')}
          description={t('accept_desc', { number: q.number, total: money(q.total, q.currency) })}
          footer={<><Button variant="secondary" onClick={() => setDialog(null)}>{t('cancel')}</Button><Button loading={busy} disabled={name.trim().length < 2} onClick={() => decide('accept')}>{t('confirm_accept')}</Button></>}>
          <Field label={t('your_name')} error={error || undefined}><Input value={name} maxLength={120} autoComplete="name" onChange={e => setName(e.target.value)} /></Field>
        </Modal>
        <Modal open={dialog === 'decline'} onClose={() => setDialog(null)} icon={XCircleIcon} title={t('decline_title')} description={t('decline_desc', { company: brand.company })}
          footer={<><Button variant="secondary" onClick={() => setDialog(null)}>{t('cancel')}</Button><Button variant="danger" loading={busy} onClick={() => decide('decline')}>{t('confirm_decline')}</Button></>}>
          <Field label={t('reason')} error={error || undefined}><Textarea rows={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
        </Modal>
      </div>
    </PublicShell>
  )
}
