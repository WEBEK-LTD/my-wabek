import React, { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, ArrowTopRightOnSquareIcon, CheckCircleIcon, ClockIcon, Cog6ToothIcon, DocumentMagnifyingGlassIcon,
  ExclamationTriangleIcon, ReceiptPercentIcon, SparklesIcon, XCircleIcon, ChatBubbleLeftEllipsisIcon, AdjustmentsHorizontalIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, Checkbox, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, Select, Skeleton, StatCard, Switch, Tabs, Textarea, cn,
} from '@/components/ui'
import type { Tone } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import {
  LANG_IDS, LockedCard, NotReadyCard, PlanUsage, SettingsBlock, Timeline, errorCode, errorText, useMoney, type LangId, type TimelineEvent,
} from '@/components/crm-qw/Shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-quick-wins/receipts'
import common from '@/locales/dashboard/crm-quick-wins/common'
import { RECEIPT_TEXTS } from '@/lib/crm-qw/texts'

type M = typeof messages.en

interface Receipt {
  id: string; status: string; media_url: string; amount: number | null; currency: string | null; paid_at: string | null
  sender_name: string | null; reference: string | null; provider: string | null; extraction_confidence: number | null; match_confidence: number | null
  matched_order_id: string | null; matched_commerce_order_id?: string | null; contact_id: string | null; phone: string | null; error: string | null; created_at: string
  candidates: { orderId: string; score: number; reasons: string[] }[]
}
interface OrderLite { id: string; order_number: string | null; total: number; currency: string | null; customer_name: string | null; phone?: string; created_at?: string; payment_status?: string; kind?: 'commerce' }
const matchedOf = (r: Receipt) => r.matched_order_id || r.matched_commerce_order_id || null
interface ListResponse {
  receipts: Receipt[]; total: number; page: number; pageSize: number; counts: Record<string, number>; orders: OrderLite[]; contacts: { id: string; name: string | null; phone: string }[]
  enabled: boolean; aiReady: boolean; plan: { allowed: boolean; limit: number; used: number }
}

interface OtherReceipt { id: string; status: string; amount: number | null; currency: string | null; created_at: string; media_url: string; order_number: string | null }

const TONE: Record<string, Tone> = { queued: 'neutral', processing: 'info', auto_matched: 'success', needs_review: 'warning', approved: 'success', rejected: 'danger', unreadable: 'neutral', failed: 'danger' }

function pctOf(n: number | null | undefined) { return Math.round((Number(n) || 0) * 100) }

function ConfidenceBar({ value }: { value: number | null }) {
  const { t, fmtNumber } = useT(messages)
  const p = pctOf(value)
  return (
    <div className="flex items-center gap-2">
      <ProgressBar size="xs" value={p} tone={p >= 80 ? 'success' : p >= 50 ? 'warning' : 'danger'} className="w-20" aria-label={t('confidence')} />
      <span className="tabular text-xs text-muted">{t('confidence_value', { n: fmtNumber(p) })}</span>
    </div>
  )
}

/* ── Review modal ─────────────────────────────────────────────────────────── */

function ReviewModal({ id, onOpen, onClose, canEdit }: { id: string | null; onOpen: (id: string) => void; onClose: () => void; canEdit: boolean }) {
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch } = useQuery<{ receipt: Receipt; contact: { name: string | null; phone: string } | null; candidates: OrderLite[]; openOrders: OrderLite[]; samePayment: OtherReceipt[]; events: TimelineEvent[] }>(
    ['crm-receipt', id], () => axios.get(`/api/crm/receipts/${id}`).then(r => r.data), { enabled: !!id })
  const [orderId, setOrderId] = useState('')
  const [note, setNote] = useState('')
  const [notify, setNotify] = useState(true)
  useEffect(() => { setOrderId((data && matchedOf(data.receipt)) || data?.receipt.candidates?.[0]?.orderId || ''); setNote('') }, [data?.receipt.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const done = () => { qc.invalidateQueries('crm-receipts'); qc.invalidateQueries(['crm-receipt', id]) }
  const automatic = data?.receipt.status === 'auto_matched'
  const decide = useMutation((action: 'approve' | 'reject') => axios.post(`/api/crm/receipts/${id}`, { action, order_id: orderId || null, note, notify, correct: automatic || undefined }), {
    onSuccess: (_r, action) => { done(); toast.success(automatic && !(action === 'approve' && orderId === matchedOf(data!.receipt)) ? t('corrected') : action === 'approve' ? t('approved') : t('rejected')); onClose() },
    onError: (e: unknown) => void toast.error(errorText(e, { order_required: t('err_order_required'), already_decided: t('err_already_decided'), order_not_found: t('err_order_not_found') }, tc('action_failed'))),
  })
  const reread = useMutation(() => axios.post('/api/crm/receipts', { action: 'process', id }), {
    onSuccess: () => done(), onError: (e: unknown) => void toast.error(errorText(e, { ai_not_configured: t('err_ai_not_configured'), already_decided: t('err_already_decided') }, tc('action_failed'))),
  })
  const r = data?.receipt
  const byId = new Map([...(data?.candidates || []), ...(data?.openOrders || [])].map(o => [o.id, o]))
  const decided = r ? ['approved', 'rejected'].includes(r.status) : true
  const evLabel = (e: TimelineEvent) => (messages.en as Record<string, string>)[`ev_${e.action}`] ? t(`ev_${e.action}` as keyof M) : t('ev_other')
  const others = [...(data?.openOrders || []).filter(o => !(r?.candidates || []).some(c => c.orderId === o.id)),
    // The order it was matched to stays in the list, though it is no longer open.
    ...(data?.candidates || []).filter(o => r && o.id === matchedOf(r) && !(r.candidates || []).some(c => c.orderId === o.id) && !(data?.openOrders || []).some(x => x.id === o.id))]
  const numberOf = (o: OrderLite) => `#${o.order_number || o.id.slice(0, 8)}`

  return (
    <Modal open={!!id} onClose={onClose} size="xl" icon={ReceiptPercentIcon} title={t('review_title')}
      description={r ? <span className="flex flex-wrap items-center gap-2"><Badge size="sm" dot tone={TONE[r.status]}>{t(`st_${r.status}` as keyof M)}</Badge><span>{data?.contact?.name || (r.phone ? `+${r.phone}` : t('unknown_customer'))}</span></span> : undefined}
      footer={canEdit && r && !decided ? (
        <>
          <Button variant="danger-soft" icon={XCircleIcon} loading={decide.isLoading && decide.variables === 'reject'} onClick={() => decide.mutate('reject')}>{t('reject')}</Button>
          <Button icon={CheckCircleIcon} loading={decide.isLoading && decide.variables === 'approve'} disabled={!orderId} onClick={() => decide.mutate('approve')}>{automatic && orderId === matchedOf(r) ? t('keep_match') : t('approve')}</Button>
        </>
      ) : <Button variant="secondary" onClick={onClose}>{tc('close')}</Button>}>
      {isError ? <LoadError size="sm" onRetry={() => refetch()} /> : isLoading || !r ? <Skeleton lines={8} /> : (
        <div className="grid gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="flex flex-col gap-2">
            <a href={r.media_url} target="_blank" rel="noopener noreferrer" className="group relative block overflow-hidden rounded-card border border-line bg-surface-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={r.media_url} alt={t('review_title')} className="max-h-[460px] w-full object-contain" />
              <span className="absolute bottom-2 end-2 inline-flex items-center gap-1 rounded-full bg-surface/90 px-2.5 py-1 text-xs text-link shadow-card"><ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('open_image')}</span>
            </a>
            <p className="text-xs text-muted">{t('received', { time: fmtDateTime(r.created_at) })}</p>
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink"><SparklesIcon className="h-4 w-4 text-violet" aria-hidden="true" />{t('extracted')}</h3>
                {canEdit && !decided && !automatic && <Button size="xs" variant="ghost" icon={ArrowPathIcon} loading={reread.isLoading} onClick={() => reread.mutate()}>{t('read_again')}</Button>}
              </div>
              {r.error && !decided && <p className="mb-2 flex items-center gap-2 rounded-card bg-warning-bg px-3 py-2 text-xs text-warning"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{(messages.en as Record<string, string>)[`err_${r.error}`] ? t(`err_${r.error}` as keyof M) : t('err_generic')}</p>}
              {!!data?.samePayment.length && (
                <div className="mb-2 flex flex-col gap-2 rounded-card bg-warning-bg p-3">
                  <p className="text-xs font-semibold text-warning">{t('same_payment')}</p>
                  {data.samePayment.map(o => (
                    <button key={o.id} type="button" onClick={() => onOpen(o.id)} className="flex items-center gap-3 rounded-card border border-line bg-surface p-2 text-start transition hover:border-line-strong">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={o.media_url} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-[10px] bg-surface-2 object-cover object-top" />
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="tabular text-sm font-semibold text-ink">{o.amount !== null ? money(o.amount, o.currency) : '—'}</span>
                          <Badge size="sm" tone={TONE[o.status]}>{t(`st_${o.status}` as keyof M)}</Badge>
                        </span>
                        <span className="text-xs text-muted">{[fmtDateTime(o.created_at), o.order_number && t('matched_to', { number: o.order_number })].filter(Boolean).join(' · ')}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-card border border-line bg-surface-2 p-4 text-sm">
                <div><dt className="text-xs text-muted">{t('amount')}</dt><dd className="tabular text-lg font-bold text-ink">{r.amount !== null ? money(r.amount, r.currency) : '—'}</dd></div>
                <div><dt className="text-xs text-muted">{t('confidence')}</dt><dd className="mt-1"><ConfidenceBar value={r.match_confidence ?? r.extraction_confidence} /></dd></div>
                <div><dt className="text-xs text-muted">{t('paid_at')}</dt><dd className="text-ink">{r.paid_at ? fmtDateTime(r.paid_at) : '—'}</dd></div>
                <div><dt className="text-xs text-muted">{t('provider')}</dt><dd className="text-ink">{r.provider || '—'}</dd></div>
                <div><dt className="text-xs text-muted">{t('sender')}</dt><dd className="truncate text-ink" dir="auto">{r.sender_name || '—'}</dd></div>
                <div><dt className="text-xs text-muted">{t('reference')}</dt><dd className="truncate text-ink" dir="ltr">{r.reference || '—'}</dd></div>
              </dl>
            </div>

            <fieldset disabled={!canEdit || decided}>
              <legend className="text-sm font-semibold text-ink">{t('candidates')}</legend>
              <p className="mb-2 text-xs text-muted">{t(automatic ? 'correct_desc' : 'candidates_desc')}</p>
              {r.candidates?.length ? (
                <div className="flex flex-col gap-2" role="radiogroup">
                  {r.candidates.slice(0, 4).map(c => {
                    const o = byId.get(c.orderId)
                    if (!o) return null
                    const on = orderId === c.orderId
                    return (
                      <button key={c.orderId} type="button" role="radio" aria-checked={on} onClick={() => setOrderId(c.orderId)}
                        className={cn('flex flex-col gap-1.5 rounded-card border p-3 text-start transition', on ? 'border-brand-teal bg-chip/40 shadow-ring' : 'border-line hover:border-line-strong')}>
                        <span className="flex items-center justify-between gap-3">
                          <span className="flex min-w-0 items-center gap-2"><span className="font-semibold text-ink" dir="ltr">{numberOf(o)}</span>{o.kind === 'commerce' && <Badge size="sm" tone="info">{t('shop_order')}</Badge>}</span>
                          <span className="tabular font-semibold text-ink">{money(o.total, o.currency)}</span>
                        </span>
                        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                          <span>{o.customer_name || (o.phone ? `+${o.phone}` : '')}</span>
                          <Badge size="sm" tone={c.score >= 0.8 ? 'success' : c.score >= 0.5 ? 'warning' : 'neutral'}>{t('score', { n: fmtNumber(pctOf(c.score)) })}</Badge>
                          {c.reasons.filter(x => (messages.en as Record<string, string>)[`r_${x}`]).map(x => <Badge key={x} size="sm" tone="neutral">{t(`r_${x}` as keyof M)}</Badge>)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : <p className="rounded-card border border-dashed border-line-strong px-3 py-4 text-center text-sm text-muted">{t('no_match')}</p>}
              {others.length > 0 && (
                <Field label={t('other_order')} className="mt-3">
                  <Select value={others.some(o => o.id === orderId) ? orderId : ''} onChange={e => setOrderId(e.target.value)} placeholder={t('choose_order')}
                    options={others.map(o => ({ value: o.id, label: [numberOf(o), o.kind === 'commerce' && t('shop_order'), money(o.total, o.currency), o.customer_name].filter(Boolean).join(' · ') }))} />
                </Field>
              )}
              {canEdit && !decided && (
                <div className="mt-4 flex flex-col gap-3">
                  <Field label={t('note')}><Input value={note} maxLength={500} onChange={e => setNote(e.target.value)} /></Field>
                  {!(automatic && orderId === matchedOf(r)) && <Checkbox label={t('notify')} checked={notify} onChange={e => setNotify(e.target.checked)} />}
                </div>
              )}
            </fieldset>

            <div>
              <h3 className="mb-3 text-sm font-semibold text-ink">{tc('timeline')}</h3>
              <Timeline events={data?.events || []} label={evLabel} />
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

/* ── Settings ─────────────────────────────────────────────────────────────── */

interface RSettings { enabled: boolean; scope: 'open_orders' | 'all_images'; auto_mark_paid: boolean; auto_threshold: number; match_window_days: number; reply_on_match: boolean; reply_on_review: boolean; message_matched: Partial<Record<LangId, string>>; message_review: Partial<Record<LangId, string>> }

function SettingsTab({ canEdit }: { canEdit: boolean }) {
  const { t, lang, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch, error } = useQuery<{ settings: RSettings }>('crm-receipt-settings', () => axios.get('/api/crm/settings?section=receipts').then(r => r.data), { retry: false })
  const [s, setS] = useState<RSettings | null>(null)
  const [l, setL] = useState<LangId>((LANG_IDS as readonly string[]).includes(lang) ? lang as LangId : 'ar')
  useEffect(() => { if (data) setS(data.settings) }, [data])
  const save = useMutation(() => axios.put('/api/crm/settings', { section: 'receipts', settings: s }), {
    onSuccess: (r) => { qc.setQueryData('crm-receipt-settings', r.data); qc.invalidateQueries('crm-receipts'); toast.success(tc('saved')) },
    onError: (e: unknown) => void toast.error(errorText(e, {}, tc('save_failed'))),
  })
  if (errorCode(error) === 'not_migrated') return <NotReadyCard />
  if (isError) return <LoadError onRetry={() => refetch()} />
  if (isLoading || !s) return <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div>
  const up = (p: Partial<RSettings>) => setS(v => (v ? { ...v, ...p } : v))
  return (
    <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save.mutate() }}>
      <fieldset disabled={!canEdit} className="grid gap-4 lg:grid-cols-2">
        <SettingsBlock title={t('s_reader')} icon={DocumentMagnifyingGlassIcon}>
          <Switch checked={s.enabled} onChange={v => up({ enabled: v })} label={t('s_enabled')} description={t('s_enabled_desc')} />
          <Field label={t('s_scope')}><Select value={s.scope} onChange={e => up({ scope: e.target.value as RSettings['scope'] })} options={[{ value: 'open_orders', label: t('s_scope_open') }, { value: 'all_images', label: t('s_scope_all') }]} /></Field>
          <Field label={t('s_window')}><Input type="number" dir="ltr" min={1} max={90} value={s.match_window_days} onChange={e => up({ match_window_days: Number(e.target.value) })} /></Field>
        </SettingsBlock>
        <SettingsBlock title={t('s_auto')} icon={AdjustmentsHorizontalIcon}>
          <Switch checked={s.auto_mark_paid} onChange={v => up({ auto_mark_paid: v })} label={t('s_auto_mark')} description={t('s_auto_mark_desc')} />
          <Field label={t('s_threshold', { n: fmtNumber(Math.round(s.auto_threshold * 100)) })} hint={t('s_threshold_hint')}>
            <input type="range" aria-label={t('s_threshold', { n: fmtNumber(Math.round(s.auto_threshold * 100)) })} min={80} max={100} step={1} value={Math.round(s.auto_threshold * 100)} disabled={!s.auto_mark_paid || !canEdit}
              onChange={e => up({ auto_threshold: Number(e.target.value) / 100 })} className="w-full accent-[rgb(18,181,190)]" />
          </Field>
        </SettingsBlock>
        <div className="lg:col-span-2">
          <SettingsBlock title={t('s_replies')} icon={ChatBubbleLeftEllipsisIcon}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Switch checked={s.reply_on_match} onChange={v => up({ reply_on_match: v })} label={t('s_reply_match')} />
              <Switch checked={s.reply_on_review} onChange={v => up({ reply_on_review: v })} label={t('s_reply_review')} />
            </div>
            <Tabs variant="segmented" size="sm" value={l} onChange={v => setL(v as LangId)} aria-label={tc('lang_auto')} tabs={LANG_IDS.map(x => ({ id: x, label: tc(`lang_${x}`) }))} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('s_text_matched')} hint={tc('placeholders', { list: '{{name}} {{order_number}} {{total}}' })}>
                <Textarea rows={4} maxLength={600} dir={l === 'ar' ? 'rtl' : 'ltr'} placeholder={RECEIPT_TEXTS.matched[l]} value={s.message_matched[l] || ''} onChange={e => up({ message_matched: { ...s.message_matched, [l]: e.target.value } })} />
              </Field>
              <Field label={t('s_text_review')}>
                <Textarea rows={4} maxLength={600} dir={l === 'ar' ? 'rtl' : 'ltr'} placeholder={RECEIPT_TEXTS.review[l]} value={s.message_review[l] || ''} onChange={e => up({ message_review: { ...s.message_review, [l]: e.target.value } })} />
              </Field>
            </div>
          </SettingsBlock>
        </div>
      </fieldset>
      {canEdit && <div className="sticky bottom-3 z-10 flex justify-end"><Button type="submit" loading={save.isLoading} className="shadow-card">{tc('save')}</Button></div>}
    </form>
  )
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default function ReceiptsPage() {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const canEdit = usePermissions().can('orders', 'edit')
  const [tab, setTab] = useState('review')
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const listTab = tab !== 'settings'
  const { data, isLoading, isError, refetch, error } = useQuery<ListResponse>(['crm-receipts', listTab ? tab : 'review', page],
    () => axios.get('/api/crm/receipts', { params: { status: listTab ? tab : 'review', page } }).then(r => r.data),
    { keepPreviousData: true, retry: false, refetchInterval: 30000 })
  const counts = data?.counts || {}
  const pages = data ? Math.ceil(data.total / data.pageSize) : 1
  const orderById = new Map((data?.orders || []).map(o => [o.id, o]))
  const contactById = new Map((data?.contacts || []).map(c => [c.id, c]))
  const notReady = errorCode(error) === 'not_migrated'

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={canEdit ? <Button variant="secondary" icon={Cog6ToothIcon} onClick={() => setTab('settings')}>{tc('settings')}</Button> : undefined}>
          <Tabs idPrefix="receipts" value={tab} onChange={v => { setTab(v); setPage(0) }} tabs={[
            { id: 'review', label: t('tab_review'), count: counts.review },
            { id: 'queue', label: t('tab_queue'), count: counts.queue },
            { id: 'auto', label: t('tab_auto'), count: counts.auto },
            { id: 'done', label: t('tab_done') },
            { id: 'all', label: t('tab_all') },
            { id: 'settings', label: t('tab_settings') },
          ]} />
        </PageHeader>
        {!canEdit && <p className="rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-muted">{tc('view_only')}</p>}

        {notReady ? <NotReadyCard /> : data && !data.plan.allowed ? <LockedCard /> : tab === 'settings' ? <SettingsTab canEdit={canEdit} /> : (
          <>
            {data && !data.enabled && (
              <Card variant="gradient" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div><h2 className="text-base font-semibold text-[#04282C]">{t('off_title')}</h2><p className="text-sm text-[#04282C]/80">{t('off_desc')}</p></div>
                {canEdit && <Button variant="dark" icon={Cog6ToothIcon} onClick={() => setTab('settings')}>{t('off_action')}</Button>}
              </Card>
            )}
            {data && data.enabled && !data.aiReady && (
              <div role="status" className="flex items-start gap-2 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('ai_missing')}</div>
            )}
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard loading={isLoading} icon={ExclamationTriangleIcon} label={t('kpi_review')} value={fmtNumber(counts.review ?? 0)} sub={t('kpi_review_sub')} subTone={(counts.review ?? 0) > 0 ? 'warning' : 'muted'} />
              <StatCard loading={isLoading} icon={SparklesIcon} label={t('kpi_auto')} value={fmtNumber(counts.auto ?? 0)} sub={t('kpi_auto_sub')} />
              <StatCard loading={isLoading} icon={CheckCircleIcon} label={t('kpi_done')} value={fmtNumber(counts.done ?? 0)} />
              <Card className="flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between"><span className="text-[13px] text-muted">{t('kpi_queue')}</span><span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><ClockIcon className="h-4 w-4" aria-hidden="true" /></span></div>
                <span className="tabular text-[30px] font-bold leading-tight text-ink">{isLoading ? '…' : fmtNumber(counts.queue ?? 0)}</span>
                {data && <PlanUsage used={data.plan.used} limit={data.plan.limit} />}
              </Card>
            </div>

            {isError ? <Card><LoadError onRetry={() => refetch()} /></Card> : isLoading ? (
              <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">{[0, 1, 2].map(i => <Skeleton key={i} className="h-72" />)}</div>
            ) : !data?.receipts.length ? (
              <EmptyState variant="card" icon={ReceiptPercentIcon} title={tab === 'review' ? t('empty_review') : t('empty_all')} description={tab === 'review' ? t('empty_review_desc') : t('empty_all_desc')} />
            ) : (
              <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
                {data.receipts.map(r => {
                  const o = orderById.get(matchedOf(r) || '')
                  const c = r.contact_id ? contactById.get(r.contact_id) : null
                  return (
                    <button key={r.id} type="button" onClick={() => setOpenId(r.id)} className="flex flex-col overflow-hidden rounded-card border border-line bg-surface text-start shadow-card transition hover:shadow-card-hover">
                      <div className="relative h-40 w-full overflow-hidden bg-surface-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={r.media_url} alt="" loading="lazy" className="h-full w-full object-cover object-top" />
                        <span className="absolute inset-x-3 top-3 flex flex-wrap gap-1.5">
                          <Badge size="sm" dot tone={TONE[r.status]} className="bg-surface/95 shadow-card">{t(`st_${r.status}` as keyof M)}</Badge>
                          {r.error === 'duplicate' && r.status === 'needs_review' && <Badge size="sm" tone="danger" className="bg-surface/95 shadow-card">{t('duplicate')}</Badge>}
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col gap-2 p-4">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="tabular text-xl font-bold text-ink">{r.amount !== null ? money(r.amount, r.currency) : '—'}</span>
                          <span className="truncate text-xs text-muted">{r.provider || ''}</span>
                        </div>
                        <p className="truncate text-sm text-body">{c?.name || r.sender_name ? <bdi>{c?.name || r.sender_name}</bdi> : (r.phone ? <span dir="ltr">+{r.phone}</span> : t('unknown_customer'))}</p>
                        <p className="text-xs text-muted">{o ? t('matched_to', { number: o.order_number || o.id.slice(0, 8) }) : t('no_match')}</p>
                        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                          <ConfidenceBar value={r.match_confidence ?? r.extraction_confidence} />
                          <span className="text-xs text-muted">{fmtRelative(r.created_at)}</span>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
            {data && pages > 1 && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted">{tc('page_of', { page: fmtNumber(data.page + 1), pages: fmtNumber(pages) })}</p>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={data.page === 0} onClick={() => setPage(data.page - 1)}>{tc('prev')}</Button>
                  <Button size="sm" variant="secondary" disabled={data.page + 1 >= pages} onClick={() => setPage(data.page + 1)}>{tc('next')}</Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <ReviewModal id={openId} onOpen={setOpenId} onClose={() => setOpenId(null)} canEdit={canEdit} />
    </DashboardLayout>
  )
}
