import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import Link from 'next/link'
import { useRouter } from 'next/router'
import {
  ArrowDownTrayIcon, ArrowTopRightOnSquareIcon, CheckCircleIcon, ClipboardDocumentIcon, ClockIcon, DocumentDuplicateIcon,
  EllipsisHorizontalIcon, ExclamationTriangleIcon, EyeIcon, InformationCircleIcon, PaperAirplaneIcon, PlusIcon, TrashIcon, UserIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, ConfirmDialog, Dropdown, Field, Input, PageHeader, Select, Skeleton, Textarea, cn, Floating } from '@/components/ui'
import { GrowthLoadState, SectionHeader, SendingFrom, copyToClipboard, growthError, useGrowthSettings, useMoney, LANGS } from '@/components/growth/shared'
import { STATUS_TONE, type QuoteFull, type QuoteItemForm } from '@/components/growth/quote-types'
import { toLocalInput } from '@/components/crm/shared'
import { computeQuoteTotals, isExpired, unnamedLines } from '@/lib/growth/core/quote-math'
import { EntityPicker } from '@/components/insights/EntityPicker'
import type { QuoteOrder } from '@/lib/growth/adapters'
import { CURRENCY_CODES } from '@/lib/commerce/constants'
import { canUseWhatsApp, phoneText } from '@/lib/channels/phone-display'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/growth/quotes'
import common from '@/locales/dashboard/growth/common'
import commonA from '@/locales/dashboard/common-a'

interface Form {
  title: string; contact_id: string | null; deal_id: string; customer_name: string; customer_phone: string; customer_email: string; customer_company: string
  language: 'en' | 'ar' | 'fr' | 'tr'; currency: string; valid_until: string; accept_action: 'none' | 'create_order' | 'win_deal'
  items: QuoteItemForm[]; discount_type: 'none' | 'percent' | 'fixed'; discount_value: number | string; terms: string; notes: string
}

const validFrom = (days: number) => toLocalInput(new Date(Date.now() + days * 86_400_000)).slice(0, 10)
const phoneDigits = (v: string) => v.replace(/\D/g, '')
const emptyItem = (tax: number): QuoteItemForm => ({ name: '', description: '', qty: 1, unit_price: '', discount_pct: 0, tax_pct: tax })

function fromQuote(q: QuoteFull): Form {
  return {
    title: q.title || '', contact_id: q.contact_id, deal_id: q.deal_id || '', customer_name: q.customer_name || '', customer_phone: q.customer_phone || '',
    customer_email: q.customer_email || '', customer_company: q.customer_company || '', language: q.language, currency: q.currency,
    valid_until: q.valid_until || '', accept_action: q.accept_action, discount_type: q.discount_type, discount_value: q.discount_value || 0,
    items: q.items.length ? q.items.map(i => ({ name: i.name, description: i.description || '', qty: i.qty, unit_price: i.unit_price, discount_pct: i.discount_pct, tax_pct: i.tax_pct })) : [emptyItem(0)],
    terms: q.terms || '', notes: q.notes || '',
  }
}

function ContactPicker({ onPick }: { onPick: (c: { id: string; name: string | null; phone: string; email: string | null }) => void }) {
  const { t } = useT(messages)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const { data, isFetching } = useQuery(['growth-contact-search', q], () => axios.get('/api/contacts', { params: { search: q, limit: 6 } }).then(r => r.data.contacts as Array<{ id: string; name: string | null; phone: string; email: string | null }>), { enabled: open && q.trim().length >= 2, keepPreviousData: true })
  return (
    <div ref={box} className="relative">
      <Input icon={UserIcon} value={q} placeholder={t('pick_contact_ph')} aria-label={t('pick_contact')}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={e => { setQ(e.target.value); setOpen(true) }} />
      {open && q.trim().length >= 2 && (
        <Floating open anchor={box} matchWidth gap={4} className="max-h-72 overflow-y-auto rounded-card border border-line bg-surface shadow-dropdown">
          {(data || []).length === 0 ? <p className="px-4 py-3 text-sm text-muted">{isFetching ? '…' : t('no_contacts')}</p> : (data || []).map(c => (
            <button key={c.id} type="button" className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-start text-sm hover:bg-surface-3"
              onMouseDown={e => e.preventDefault()} onClick={() => { onPick(c); setQ(''); setOpen(false) }}>
              <span className="truncate font-medium text-ink" dir="auto">{c.name || '—'}</span>
              <span className="shrink-0 text-xs text-muted" dir="ltr">{phoneText(c.phone)}</span>
            </button>
          ))}
        </Floating>
      )}
    </div>
  )
}

/** What accepting the quote did not do, or an order that asks for another total than the customer accepted. */
function AcceptNotice({ quote, order, canEdit }: { quote: QuoteFull; order: QuoteOrder | null; canEdit: boolean }) {
  const { t } = useT(messages)
  const money = useMoney()
  const qc = useQueryClient()
  const createMut = useMutation(() => axios.post(`/api/growth/quotes/${quote.id}/order`).then(r => r.data.order as QuoteOrder | null), {
    onSuccess: o => { if (o) toast.success(t('order_created', { number: o.number })) },
    onError: () => void toast.error(t('order_failed')),
    onSettled: () => void qc.invalidateQueries(['growth-quote', quote.id]),
  })
  if (quote.status !== 'accepted') return null
  const missing = quote.accept_action === 'create_order' && !quote.order_id
  const byHand = quote.accept_error === 'invalid_phone' || quote.accept_error === 'invalid_currency' // trying again cannot help
  let text = ''
  if (missing) {
    text = t('order_missing')
    if (quote.accept_error === 'invalid_phone') text += ` ${t('order_missing_phone')}`
    if (quote.accept_error === 'invalid_currency') text += ` ${t('order_missing_currency', { currency: quote.currency })}`
  } else if (order?.differs) text = t('order_differs', { number: order.number, total: money(order.total, order.currency), accepted: money(quote.total, quote.currency) })
  else if (quote.accept_action === 'win_deal' && quote.accept_error) text = t(quote.accept_error === 'no_deal' ? 'deal_missing' : quote.accept_error === 'deal_currency' ? 'deal_currency' : 'deal_failed')
  if (!text) return null
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2.5"><ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" /><span>{text}</span></p>
      {missing && !byHand && canEdit && <Button size="sm" variant="secondary" loading={createMut.isLoading} onClick={() => createMut.mutate()}>{t('create_order')}</Button>}
      {order?.differs && <Button size="sm" variant="secondary" href={`/dashboard/commerce/orders/${order.id}`}>{t('open_order')}</Button>}
    </div>
  )
}

export default function QuoteEditorPage() {
  const { t, fmtNumber, fmtDateTime, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tca } = useT(commonA)
  const money = useMoney()
  const router = useRouter()
  const qc = useQueryClient()
  const id = String(router.query.id || '')
  const isNew = id === 'new'
  const { can } = usePermissions()
  const canEdit = can('growth', 'edit')
  const plan = useQuery('plan-features', () => axios.get('/api/billing/plan-features').then(r => r.data), { staleTime: 300_000 })
  const canDeals = can('crm', 'view') && plan.data?.features?.allow_crm !== false
  const settingsQ = useGrowthSettings()
  const quoteQ = useQuery<{ quote: QuoteFull; link: string; views: Array<{ id: string; started_at: string; seconds: number; device: string | null }>; order: QuoteOrder | null; deal: { id: string; title: string } | null }>(
    ['growth-quote', id], () => axios.get(`/api/growth/quotes/${id}`).then(r => r.data), { enabled: !!id && !isNew })
  const [form, setForm] = useState<Form | null>(null)
  const [initial, setInitial] = useState<string>('')
  const [confirmSend, setConfirmSend] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [errors, setErrors] = useState<{ phone?: string; items?: string; line?: number; deal?: string; valid?: string }>({})
  const [dealName, setDealName] = useState('')
  const [confirmChange, setConfirmChange] = useState(false)
  const loadedFor = useRef<string>('')

  // Initialise the form once per quote (or from the defaults for a new one).
  useEffect(() => {
    if (!router.isReady) return
    if (!isNew && quoteQ.data && loadedFor.current !== id) {
      const f = fromQuote(quoteQ.data.quote)
      setForm(f); setInitial(JSON.stringify(f)); loadedFor.current = id
      setDealName(quoteQ.data.deal?.title || '')
    }
    if (isNew && settingsQ.data && loadedFor.current !== 'new') {
      const s = settingsQ.data.settings
      const lang = s.messaging.default_language
      const q = router.query
      const f: Form = {
        title: '', contact_id: typeof q.contact_id === 'string' ? q.contact_id : null, deal_id: typeof q.deal_id === 'string' ? q.deal_id : '',
        customer_name: typeof q.name === 'string' ? q.name : '', customer_phone: typeof q.phone === 'string' ? q.phone.replace(/\D/g, '') : '',
        customer_email: '', customer_company: '', language: lang, currency: typeof q.currency === 'string' && /^[A-Z]{3}$/.test(q.currency) ? q.currency : s.quotes.currency,
        valid_until: validFrom(s.quotes.valid_days),
        accept_action: typeof q.deal_id === 'string' ? 'win_deal' : s.quotes.accept_action,
        items: [emptyItem(s.quotes.tax_pct)], discount_type: 'none', discount_value: 0,
        terms: s.quotes.terms[lang] || s.quotes.terms.en || '', notes: '',
      }
      if (f.deal_id) axios.get(`/api/crm/deals/${f.deal_id}`).then(r => setDealName(r.data.deal?.title || '')).catch(() => {})
      setForm(f); setInitial(JSON.stringify(f)); loadedFor.current = 'new'
    }
  }, [router.isReady, router.query, isNew, id, quoteQ.data, settingsQ.data])

  const quote = quoteQ.data?.quote
  const decided = quote?.status === 'accepted' || quote?.status === 'declined'
  const editable = canEdit && !decided
  const dirty = !!form && JSON.stringify(form) !== initial
  const cur = form?.currency || 'USD'
  const totals = useMemo(() => computeQuoteTotals(form?.items || [], form?.discount_type || 'none', form?.discount_value, cur), [form?.items, form?.discount_type, form?.discount_value, cur])
  const shown = quote && !dirty ? quote : totals // the saved amounts are what the customer sees
  const lineTotal = (it: QuoteItemForm) => computeQuoteTotals([{ ...it, name: it.name || '-' }], 'none', 0, cur).subtotal
  const link = quoteQ.data?.link
  const order = quoteQ.data?.order

  const set = (patch: Partial<Form>) => setForm(f => (f ? { ...f, ...patch } : f))
  /** Terms nobody has edited follow the language. */
  const setLanguage = (language: Form['language']) => {
    const terms = settingsQ.data?.settings.quotes.terms || {}
    const standard = (l: Form['language']) => terms[l] || terms.en || ''
    set({ language, ...(form && form.terms === standard(form.language) ? { terms: standard(language) } : {}) })
  }
  const setItem = (i: number, patch: Partial<QuoteItemForm>) => setForm(f => (f ? { ...f, items: f.items.map((it, k) => (k === i ? { ...it, ...patch } : it)) } : f))

  const body = () => ({ ...form, deal_id: form?.deal_id || null })
  const saveMut = useMutation(async () => {
    if (isNew) return (await axios.post('/api/growth/quotes', body())).data.quote as QuoteFull
    return (await axios.put(`/api/growth/quotes/${id}`, body())).data.quote as QuoteFull
  }, {
    onSuccess: q => {
      qc.invalidateQueries('growth-quotes')
      const f = fromQuote(q)
      setInitial(JSON.stringify(f)); setForm(f)
      if (isNew) { loadedFor.current = q.id; void router.replace(`/dashboard/quotes/${q.id}`) } else qc.invalidateQueries(['growth-quote', id])
    },
    onError: () => {}, // both callers say why
  })

  const validate = (forSend: boolean) => {
    const e: typeof errors = {}
    const [line] = unnamedLines(form?.items)
    if (line) { e.items = t('err_item_name', { n: line }); e.line = line } else if (!totals.items.length) e.items = t('err_items')
    if (form?.accept_action === 'win_deal' && !form.deal_id) e.deal = t('err_deal')
    if (forSend && phoneDigits(form?.customer_phone || '').length < 7) e.phone = t('err_customer_phone')
    if (forSend && isExpired(form?.valid_until)) e.valid = t('err_valid_until')
    setErrors(e)
    const first = Object.keys(e).length ? e : null
    // The marked field can be far away from the button.
    if (first) window.setTimeout(() => document.querySelector('[data-quote-form] [aria-invalid="true"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50)
    return !first
  }

  /** `sure`: the owner knows that the customer already has this quote. */
  const save = async (sure = false) => {
    if (!validate(false)) return
    if (!sure && dirty && (quote?.status === 'sent' || quote?.status === 'viewed')) { setConfirmChange(true); return }
    setConfirmChange(false)
    try { await saveMut.mutateAsync(); toast.success(t('saved')) } catch (e) { toast.error(growthError(e)) }
  }

  const sendMut = useMutation(async () => {
    let qid = id
    if (dirty || isNew) qid = (await saveMut.mutateAsync()).id
    await axios.post(`/api/growth/quotes/${qid}/send`)
    return qid
  }, {
    onSuccess: qid => {
      setConfirmSend(false)
      toast.success(t('sent_toast', { phone: `+${form?.customer_phone}` }))
      qc.invalidateQueries('growth-quotes'); qc.invalidateQueries(['growth-quote', qid])
    },
    onError: (e: unknown) => { setConfirmSend(false); toast.error(growthError(e)) },
  })

  const deleteMut = useMutation(() => axios.delete(`/api/growth/quotes/${id}`), {
    onSuccess: () => { qc.invalidateQueries('growth-quotes'); toast.success(t('deleted')); void router.push('/dashboard/quotes') },
    onError: (e: unknown) => void toast.error(growthError(e)),
  })

  const duplicateMut = useMutation(() => axios.post('/api/growth/quotes', { ...body(), valid_until: validFrom(settingsQ.data?.settings.quotes.valid_days || 14) }).then(r => r.data.quote as QuoteFull), {
    onSuccess: q => { qc.invalidateQueries('growth-quotes'); toast.success(t('duplicated')); loadedFor.current = ''; void router.push(`/dashboard/quotes/${q.id}`) },
    onError: (e: unknown) => void toast.error(growthError(e)),
  })

  const loading = (isNew ? settingsQ.isLoading : quoteQ.isLoading) || !form
  const loadError = isNew ? settingsQ.error : quoteQ.error
  const title = isNew ? t('new_title') : quote ? t('edit_title', { number: quote.number }) : t('page_title')
  const duration = (s: number) => (s < 60 ? t('secs', { n: s }) : t('mins', { m: Math.floor(s / 60), s: s % 60 }))

  return (
    <DashboardLayout title={title}>
      <div className="flex flex-col gap-6">
        <PageHeader
          back={{ href: '/dashboard/quotes', label: t('back') }}
          eyebrow={tc('eyebrow')}
          title={<span className="inline-flex flex-wrap items-center gap-3">{title}{quote && <Badge tone={STATUS_TONE[quote.status]} dot>{t(`s_${quote.status}`)}</Badge>}</span>}
          actions={loadError ? undefined : (
            <div className="flex flex-wrap items-center gap-2">
              {!isNew && quote && (
                <Dropdown label={tc('more')} triggerClassName="h-11 w-11 justify-center rounded-btn border border-line-strong text-muted hover:bg-surface-3 hover:text-ink"
                  trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
                  items={[
                    { label: t('download_pdf'), icon: ArrowDownTrayIcon, onClick: () => window.open(`/api/growth/quotes/${id}/pdf`, '_blank') },
                    ...(link && quote.status !== 'draft' ? [
                      { label: t('open_page'), icon: ArrowTopRightOnSquareIcon, onClick: () => window.open(`${link}?preview=1`, '_blank', 'noopener') },
                      { label: t('copy_link'), icon: ClipboardDocumentIcon, onClick: () => copyToClipboard(link, tc('link_copied')) },
                    ] : []),
                    ...(canEdit ? [
                      { label: t('duplicate'), icon: DocumentDuplicateIcon, onClick: () => duplicateMut.mutate() },
                      { label: t('delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setConfirmDelete(true) },
                    ] : []),
                  ]} />
              )}
              {editable && <Button variant="secondary" onClick={() => void save()} loading={saveMut.isLoading && !sendMut.isLoading} disabled={!dirty && !isNew}>{t('save_draft')}</Button>}
              {editable && <Button icon={PaperAirplaneIcon} onClick={() => { if (validate(true)) setConfirmSend(true) }}>{quote?.sent_at ? t('resend') : t('send')}</Button>}
            </div>
          )}
        />

        {quote && !loadError && <AcceptNotice quote={quote} order={order || null} canEdit={canEdit} />}
        {loadError ? <GrowthLoadState error={loadError} feature="allow_quotes" onRetry={() => (isNew ? settingsQ.refetch() : quoteQ.refetch())} /> : loading || !form ? (
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]"><Skeleton className="h-[520px] w-full" /><Skeleton className="h-80 w-full" /></div>
        ) : (
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
            <fieldset data-quote-form="" disabled={!editable} className="flex min-w-0 flex-col gap-6">
              {decided && (
                <div className="flex items-start gap-2.5 rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-body">
                  <InformationCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" /><p>{t('decided_note')}</p>
                </div>
              )}
              {/* Customer */}
              <Card padding="none">
                <SectionHeader title={t('customer')} icon={UserIcon} action={editable ? <div className="w-full sm:w-72"><ContactPicker onPick={c => set({ contact_id: c.id, customer_name: c.name || '', customer_phone: canUseWhatsApp(c.phone) ? c.phone.replace(/\D/g, '') : '', customer_email: c.email || form.customer_email })} /></div> : undefined} />
                <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
                  <Field label={t('f_name')}><Input value={form.customer_name} maxLength={160} onChange={e => set({ customer_name: e.target.value })} /></Field>
                  <Field label={t('f_phone')} error={errors.phone} hint={errors.phone ? undefined : tc('phone_hint')}>
                    <Input dir="ltr" inputMode="tel" value={form.customer_phone} placeholder={tc('phone_ph')} onChange={e => { const customer_phone = e.target.value.replace(/[^\d+ ]/g, ''); set({ customer_phone, ...(phoneDigits(customer_phone) !== phoneDigits(form.customer_phone) ? { contact_id: null } : {}) }); // another number, another customer
                       setErrors(x => ({ ...x, phone: undefined })) }} />
                  </Field>
                  <Field label={t('f_company')}><Input value={form.customer_company} maxLength={160} onChange={e => set({ customer_company: e.target.value })} /></Field>
                  <Field label={t('f_email')}><Input type="email" dir="ltr" value={form.customer_email} maxLength={200} onChange={e => set({ customer_email: e.target.value })} /></Field>
                </div>
              </Card>

              {/* Line items */}
              <Card padding="none">
                <SectionHeader title={t('items')} icon={PlusIcon} tone="violet" />
                <div className="p-5 sm:p-6">
                  <Field label={t('f_title')} className="mb-5"><Input value={form.title} maxLength={200} placeholder={t('f_title_ph')} onChange={e => set({ title: e.target.value })} /></Field>
                  <div className="hidden grid-cols-[minmax(0,1fr)_60px_100px_60px_60px_100px_32px] gap-2 px-1 pb-2 text-xs font-medium text-muted 2xl:grid">
                    <span>{t('item_name')}</span><span className="text-end">{t('item_qty')}</span><span className="text-end">{t('item_price')}</span>
                    <span className="text-end">{t('item_disc')}</span><span className="text-end">{t('item_tax')}</span><span className="text-end">{t('item_total')}</span><span />
                  </div>
                  <ol className="flex flex-col gap-3 2xl:gap-4">
                    {form.items.map((it, i) => (
                      <li key={i} className="rounded-card border border-line bg-surface-2/60 p-3 2xl:border-0 2xl:bg-transparent 2xl:p-0">
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-[minmax(0,1fr)_60px_100px_60px_60px_100px_32px] 2xl:items-start">
                          <div className="col-span-2 sm:col-span-4 2xl:col-span-1">
                            <Input size="sm" value={it.name} maxLength={200} placeholder={t('item_name_ph')} aria-label={`${t('item_name')} ${i + 1}`} invalid={errors.line === i + 1} onChange={e => { setItem(i, { name: e.target.value }); setErrors(x => ({ ...x, items: undefined, line: undefined })) }} />
                          </div>
                          <label className="flex flex-col gap-1 2xl:block"><span className="text-xs text-muted 2xl:sr-only">{t('item_qty')}</span>
                            <Input size="sm" type="number" dir="ltr" min={0} step="any" value={it.qty} className="text-end" onChange={e => setItem(i, { qty: e.target.value })} /></label>
                          <label className="flex flex-col gap-1 2xl:block"><span className="text-xs text-muted 2xl:sr-only">{t('item_price')}</span>
                            <Input size="sm" type="number" dir="ltr" min={0} step="any" value={it.unit_price} placeholder="0.00" className="text-end" onChange={e => setItem(i, { unit_price: e.target.value })} /></label>
                          <label className="flex flex-col gap-1 2xl:block"><span className="text-xs text-muted 2xl:sr-only">{t('item_disc')}</span>
                            <Input size="sm" type="number" dir="ltr" min={0} max={100} step="any" value={it.discount_pct} className="text-end" onChange={e => setItem(i, { discount_pct: e.target.value })} /></label>
                          <label className="flex flex-col gap-1 2xl:block"><span className="text-xs text-muted 2xl:sr-only">{t('item_tax')}</span>
                            <Input size="sm" type="number" dir="ltr" min={0} max={100} step="any" value={it.tax_pct} className="text-end" onChange={e => setItem(i, { tax_pct: e.target.value })} /></label>
                          <div className="col-span-2 flex items-center sm:col-span-4 justify-between gap-2 2xl:col-span-1 2xl:h-9 2xl:justify-end">
                            <span className="text-xs text-muted 2xl:sr-only">{t('item_total')}</span>
                            <span className="ms-auto tabular text-sm font-semibold text-ink 2xl:ms-0">{money(lineTotal(it), cur)}</span>
                            {editable && form.items.length > 1 && (
                              <Button size="icon-sm" variant="ghost" icon={TrashIcon} className="2xl:hidden" aria-label={t('remove_item', { n: i + 1 })} onClick={() => set({ items: form.items.filter((_, k) => k !== i) })} />
                            )}
                          </div>
                          <div className="hidden justify-end 2xl:flex">
                            {editable && form.items.length > 1 && (
                              <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove_item', { n: i + 1 })} onClick={() => set({ items: form.items.filter((_, k) => k !== i) })} />
                            )}
                          </div>
                          <div className="col-span-2 -mt-0.5 sm:col-span-4 2xl:col-span-6">
                            <Input size="sm" value={it.description} maxLength={1000} placeholder={t('item_desc_ph')} aria-label={`${t('item_desc_ph')} ${i + 1}`} onChange={e => setItem(i, { description: e.target.value })} className="text-muted" />
                          </div>
                        </div>
                      </li>
                    ))}
                  </ol>
                  {errors.items && <p role="alert" className="mt-2 text-sm text-danger">{errors.items}</p>}
                  {editable && form.items.length < 100 && (
                    <Button variant="ghost" size="sm" icon={PlusIcon} className="mt-3" onClick={() => set({ items: [...form.items, emptyItem(settingsQ.data?.settings.quotes.tax_pct || 0)] })}>{t('add_item')}</Button>
                  )}
                  <div className="mt-5 grid gap-4 border-t border-line-soft pt-5 sm:grid-cols-2">
                    <Field label={t('discount')}>
                      <div className="flex gap-2">
                        <Select value={form.discount_type} onChange={e => set({ discount_type: e.target.value as Form['discount_type'] })}
                          options={[{ value: 'none', label: t('disc_none') }, { value: 'percent', label: t('disc_percent') }, { value: 'fixed', label: t('disc_fixed') }]} />
                        {form.discount_type !== 'none' && (
                          <Input type="number" dir="ltr" min={0} step="any" value={form.discount_value} aria-label={t('discount')} className="w-28 text-end"
                            endAdornment={<span className="text-xs text-muted">{form.discount_type === 'percent' ? '%' : cur}</span>}
                            onChange={e => set({ discount_value: e.target.value })} />
                        )}
                      </div>
                    </Field>
                  </div>
                </div>
              </Card>

              {/* Details, terms */}
              <Card padding="none">
                <SectionHeader title={t('details')} icon={InformationCircleIcon} tone="success" />
                <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
                  <Field label={t('f_language')}>
                    <Select value={form.language} onChange={e => setLanguage(e.target.value as Form['language'])} options={LANGS.map(l => ({ value: l, label: tc(`lang_${l}` as 'lang_en') }))} />
                  </Field>
                  <Field label={t('f_currency')}>
                    <Select value={form.currency} onChange={e => set({ currency: e.target.value })} options={Array.from(new Set([form.currency, ...CURRENCY_CODES])).map(c => ({ value: c, label: c }))} />
                  </Field>
                  <Field label={t('f_valid_until')} error={errors.valid}><Input type="date" dir="ltr" value={form.valid_until} onChange={e => { set({ valid_until: e.target.value }); setErrors(x => ({ ...x, valid: undefined })) }} /></Field>
                  <Field label={t('f_accept_action')}>
                    <Select value={form.accept_action} onChange={e => set({ accept_action: e.target.value as Form['accept_action'] })}
                      options={[{ value: 'none', label: t('accept_none') }, { value: 'create_order', label: t('accept_order') }, { value: 'win_deal', label: canDeals ? t('accept_deal') : `${t('accept_deal')} ${t('deal_no_right')}`, disabled: !canDeals }]} />
                  </Field>
                  {form.accept_action === 'win_deal' && (
                    <Field label={t('f_deal')} hint={errors.deal ? undefined : t('f_deal_hint')} error={errors.deal} className="sm:col-span-2">
                      <EntityPicker kind="deal" value={form.deal_id ? { id: form.deal_id, name: dealName || t('deal_unknown') } : null}
                        onChange={d => { set({ deal_id: d?.id || '' }); setDealName(d?.name || ''); setErrors(x => ({ ...x, deal: undefined })) }} />
                    </Field>
                  )}
                  <Field label={t('terms')} className="sm:col-span-2">
                    <Textarea rows={4} value={form.terms} maxLength={4000} dir={form.language === 'ar' ? 'rtl' : 'ltr'} onChange={e => set({ terms: e.target.value })} />
                  </Field>
                  <Field label={t('notes')} className="sm:col-span-2">
                    <Textarea rows={2} value={form.notes} maxLength={2000} dir={form.language === 'ar' ? 'rtl' : 'ltr'} onChange={e => set({ notes: e.target.value })} />
                  </Field>
                </div>
              </Card>
            </fieldset>

            {/* Summary + tracking */}
            <aside className="flex flex-col gap-6 xl:sticky xl:top-20">
              <Card padding="none" className="overflow-hidden">
                <div className="h-1.5 bg-brand-gradient-x" />
                <dl className="flex flex-col gap-2.5 p-5 text-sm">
                  <div className="flex justify-between gap-3"><dt className="text-muted">{t('subtotal')}</dt><dd className="tabular text-ink">{money(shown.subtotal, cur)}</dd></div>
                  {shown.discount_total > 0 && <div className="flex justify-between gap-3"><dt className="text-muted">{t('discount')}</dt><dd className="tabular text-success">{money(-shown.discount_total, cur)}</dd></div>}
                  <div className="flex justify-between gap-3"><dt className="text-muted">{t('tax')}</dt><dd className="tabular text-ink">{money(shown.tax_total, cur)}</dd></div>
                  <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-line-soft pt-3"><dt className="font-semibold text-ink">{t('total')}</dt><dd className="tabular text-2xl font-bold text-ink">{money(shown.total, cur)}</dd></div>
                </dl>
                {editable && (
                  <div className="flex flex-col gap-2 border-t border-line-soft p-4">
                    <Button fullWidth icon={PaperAirplaneIcon} onClick={() => { if (validate(true)) setConfirmSend(true) }}>{quote?.sent_at ? t('resend') : t('send')}</Button>
                    {dirty && <p className="text-center text-xs text-warning">{t('unsaved')}</p>}
                    <SendingFrom data={settingsQ.data} className="text-center" />
                  </div>
                )}
              </Card>

              {quote && (
                <Card padding="none">
                  <SectionHeader title={t('tracking')} icon={EyeIcon} tone="violet" />
                  <ul className="flex flex-col gap-3 p-5 text-sm">
                    {[
                      { icon: ClockIcon, label: t('tr_created'), value: fmtDateTime(quote.created_at), on: true },
                      { icon: PaperAirplaneIcon, label: t('tr_sent'), value: quote.sent_at ? fmtDateTime(quote.sent_at) : tc('never'), on: !!quote.sent_at },
                      { icon: EyeIcon, label: t('tr_first_view'), value: quote.first_viewed_at ? fmtDateTime(quote.first_viewed_at) : tc('never'), on: !!quote.first_viewed_at },
                      { icon: EyeIcon, label: t('tr_last_view'), value: quote.last_viewed_at ? fmtRelative(quote.last_viewed_at) : tc('never'), on: !!quote.last_viewed_at },
                    ].map((r, i) => (
                      <li key={i} className="flex items-center gap-3">
                        <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', r.on ? 'bg-chip text-brand-ink' : 'bg-surface-3 text-muted')}><r.icon className="h-4 w-4" aria-hidden="true" /></span>
                        <span className="min-w-0 flex-1 text-muted">{r.label}</span>
                        <span className="text-end font-medium text-ink">{r.value}</span>
                      </li>
                    ))}
                    <li className="grid grid-cols-2 gap-3 pt-1">
                      <div className="rounded-xl bg-surface-2 p-3"><p className="text-xs text-muted">{t('tr_views')}</p><p className="tabular mt-0.5 text-lg font-bold text-ink">{fmtNumber(quote.view_count)}</p></div>
                      <div className="rounded-xl bg-surface-2 p-3"><p className="text-xs text-muted">{t('tr_time')}</p><p className="tabular mt-0.5 text-lg font-bold text-ink">{duration(quote.view_seconds || 0)}</p></div>
                    </li>
                    {quote.status === 'accepted' && (
                      <li className="flex items-start gap-3 rounded-xl bg-success-bg p-3 text-success">
                        <CheckCircleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
                        <span><b className="font-semibold">{t('tr_accepted', { name: quote.decision_name || quote.customer_name || '' })}</b><br /><span className="text-xs">{fmtDateTime(quote.accepted_at)}</span>
                          {order && <><br /><Link href={`/dashboard/commerce/orders/${order.id}`} className="text-xs font-semibold underline">{t('tr_order', { number: order.number })}</Link></>}</span>
                      </li>
                    )}
                    {quote.status === 'declined' && (
                      <li className="flex items-start gap-3 rounded-xl bg-danger-bg p-3 text-danger">
                        <XCircleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
                        <span><b className="font-semibold">{t('tr_declined')}</b> · <span className="text-xs">{fmtDateTime(quote.declined_at)}</span>{quote.decline_reason && <><br /><span className="text-xs">{t('tr_reason', { reason: quote.decline_reason })}</span></>}</span>
                      </li>
                    )}
                  </ul>
                  <div className="border-t border-line-soft px-5 py-4">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{t('sessions')}</h3>
                    {(quoteQ.data?.views || []).length === 0 ? <p className="text-sm text-muted">{t('no_sessions')}</p> : (
                      <ul className="flex flex-col gap-1.5 text-[13px]">
                        {(quoteQ.data?.views || []).slice(0, 8).map(v => (
                          <li key={v.id} className="flex justify-between gap-3"><span className="text-muted">{fmtDateTime(v.started_at)}</span><span className="text-ink">{t('session_line', { device: v.device || '—', duration: duration(v.seconds || 0) })}</span></li>
                        ))}
                      </ul>
                    )}
                  </div>
                </Card>
              )}
            </aside>
          </div>
        )}
      </div>

      <ConfirmDialog open={confirmSend} onClose={() => setConfirmSend(false)} onConfirm={() => sendMut.mutate()} loading={sendMut.isLoading}
        title={t('send_confirm_title')} description={t('send_confirm_desc', { number: quote?.number || '', total: money(shown.total, cur) })}
        confirmLabel={t('send')} cancelLabel={tca('cancel')} />
      <ConfirmDialog open={confirmChange} onClose={() => setConfirmChange(false)} onConfirm={() => { void save(true) }} loading={saveMut.isLoading}
        title={t('change_title')} description={t('change_desc', { number: quote?.number || '' })} confirmLabel={t('change_ok')} cancelLabel={tca('cancel')} />
      <ConfirmDialog destructive open={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={() => deleteMut.mutate()} loading={deleteMut.isLoading}
        title={t('delete_title')} description={t('delete_desc')} confirmLabel={t('delete')} cancelLabel={tca('cancel')} />
    </DashboardLayout>
  )
}
