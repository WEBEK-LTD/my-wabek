import React, { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, BanknotesIcon, CheckCircleIcon, ChatBubbleLeftEllipsisIcon, ClockIcon, Cog6ToothIcon,
  ExclamationTriangleIcon, NoSymbolIcon, PaperAirplaneIcon, PlusIcon, ShieldExclamationIcon, ShoppingBagIcon,
  TrashIcon, XCircleIcon, BuildingStorefrontIcon, DocumentTextIcon, CurrencyDollarIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  AreaChart, Badge, Button, Card, CardHeader, Checkbox, DataTable, EmptyState, Field, Input, Modal, PageHeader,
  SearchInput, Select, Skeleton, StatCard, Switch, Tabs, Textarea, cn,
} from '@/components/ui'
import type { Tone } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import {
  LANG_IDS, LockedCard, MoneyTotals, NotReadyCard, PlanUsage, RangeTabs, SettingsBlock, Timeline, errorCode, errorText, useMoney,
  type LangId, type RangeId, type TimelineEvent,
} from '@/components/crm-qw/Shared'
import { CurrencyField } from '@/components/CurrencyField'
import { sendErrorText } from '@/lib/send-error-text'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-quick-wins/cod'
import common from '@/locales/dashboard/crm-quick-wins/common'
import { COD_TEXTS } from '@/lib/crm-qw/texts'
import type { Money } from '@/lib/crm-qw/logic'

type M = typeof messages.en

interface Order {
  id: string; source: string; external_id: string | null; order_number: string | null; customer_name: string | null; phone: string
  currency: string | null; total: number; items: { name: string; quantity?: number; price?: number }[]; shipping_address: string | null
  payment_method: string; payment_status: string; status: string; status_reason: string | null; send_error: string | null
  risk_score: number; risk_reasons: string[]; reply_text: string | null; rescheduled_to: string | null
  store_sync_status: string; store_sync_error: string | null; sent_at: string | null; created_at: string
}
interface OrdersResponse {
  orders: Order[]; total: number; page: number; pageSize: number; currency: string; enabled: boolean
  kpis: { orders: number; confirmed: number; cancelled: number; noAnswer: number; awaiting: number; flagged: number; failed: number; confirmationRate: number | null; confirmedTotals: Money[]; cancelledTotals: Money[]; moneySaved: number }
  daily: { date: string; confirmed: number; cancelled: number; waiting: number }[]
  plan: { allowed: boolean; limit: number; used: number }
}

const STATUS_TONE: Record<string, Tone> = {
  pending: 'info', awaiting_reply: 'warning', reschedule_requested: 'warning', confirmed: 'success', rescheduled: 'success',
  cancelled: 'danger', no_answer: 'danger', flagged: 'violet', failed: 'danger', not_required: 'neutral',
}
const RISK_TONE: Record<string, Tone> = { low: 'success', medium: 'warning', high: 'danger' }
const riskLevel = (s: number) => (s >= 60 ? 'high' : s >= 30 ? 'medium' : 'low')

function useOrderText() {
  const { t, lang } = useT(messages)
  /** Why a message was not sent: our own words for the bot's reasons, else what WhatsApp said. */
  const sendError = (code: string | null): string => {
    const key = `err_${code || 'send_failed'}` as keyof M
    return (messages.en as Record<string, string>)[key as string] ? t(key) : sendErrorText(code, lang)
  }
  const reasonText = (o: Order): string | null => {
    if (o.status === 'flagged' && o.status_reason === 'blocklist') return t('held_blocklist')
    if (o.status === 'flagged' && o.status_reason === 'high_risk') return t('held_high_risk')
    if (o.status === 'flagged' && o.status_reason === 'no_date') return t('held_no_date')
    if (o.status === 'flagged' && o.status_reason === 'unclear_reply') return t('held_unclear_reply')
    if (o.status === 'failed') return sendError(o.send_error)
    return null
  }
  return { t, reasonText, sendError }
}

/* ── Order detail ─────────────────────────────────────────────────────────── */

function OrderModal({ orderId, onClose, canEdit }: { orderId: string | null; onClose: () => void; canEdit: boolean }) {
  const { t, reasonText, sendError } = useOrderText()
  const { t: tc, fmtDateTime } = useT(common)
  const money = useMoney()
  const qc = useQueryClient()
  const [notify, setNotify] = useState(true)
  const { data, isLoading, isError, refetch } = useQuery<{ order: Order; events: TimelineEvent[]; receipts: { id: string; status: string; amount: number; currency: string; created_at: string }[]; blocked: boolean }>(
    ['crm-cod-order', orderId], () => axios.get(`/api/crm/cod/orders/${orderId}`).then(r => r.data), { enabled: !!orderId },
  )
  const act = useMutation((action: string) => axios.post(`/api/crm/cod/orders/${orderId}`, { action, notify }), {
    onSuccess: (r, action) => {
      qc.invalidateQueries(['crm-cod-order', orderId]); qc.invalidateQueries('crm-cod-orders')
      const out = r.data?.outcome as { sent: boolean | null; code: string | null; store: 'updated' | 'nothing' | 'failed' | null } | undefined
      if (out?.sent === false) toast.error(action === 'send' ? sendError(out.code) : t('act_done_unsent', { reason: sendError(out.code) }), { duration: 8000 })
      if (out?.store === 'failed') toast.error(t(action === 'sync' ? 'store_failed' : 'act_done_store_failed'), { duration: 8000 })
      if (out?.store === 'nothing' && action === 'sync') toast(t('act_store_nothing'))
      else if (out?.sent !== false && out?.store !== 'failed') toast.success(t('act_done'))
    },
    onError: (e: unknown) => void toast.error(errorText(e, {}, tc('action_failed'))),
  })
  const o = data?.order
  const decided = o ? ['confirmed', 'rescheduled', 'cancelled'].includes(o.status) : true
  const evLabel = (e: TimelineEvent) => {
    const key = `ev_${e.action}` as keyof M
    if (e.action === 'late_answer') return t('ev_late_answer', { reply: String(e.detail?.reply || '') || '—' })
    if (e.action === 'rescheduled') return t('ev_rescheduled', { date: String(e.detail?.date || '') })
    return (messages.en as Record<string, string>)[key as string] ? t(key) : t('ev_other')
  }
  const reason = o ? reasonText(o) : null

  return (
    <Modal open={!!orderId} onClose={onClose} size="lg" icon={ShoppingBagIcon}
      title={o ? t('detail_title', { number: o.order_number || o.id.slice(0, 8) }) : '…'}
      description={o ? <span className="flex flex-wrap items-center gap-2"><Badge size="sm" tone={STATUS_TONE[o.status] || 'neutral'} dot>{t(`st_${o.status}` as keyof M)}</Badge><span>{t(`source_${o.source}` as keyof M)}</span><span aria-hidden="true">·</span><span className="tabular">{fmtDateTime(o.created_at)}</span></span> : undefined}
      footer={<Button variant="secondary" onClick={onClose}>{tc('close')}</Button>}>
      {isError ? <LoadError size="sm" onRetry={() => refetch()} /> : isLoading || !o ? <Skeleton lines={6} /> : (
        <div className="flex flex-col gap-5">
          {reason && (
            <div className="flex items-start gap-2 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
              <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{reason}</span>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-card border border-line bg-surface-2 p-4">
              <p className="text-xs text-muted">{t('col_customer')}</p>
              <p className="mt-1 truncate font-semibold text-ink" dir="auto">{o.customer_name || '—'}</p>
              <p className="text-xs text-muted" dir="ltr">+{o.phone}</p>
            </div>
            <div className="rounded-card border border-line bg-surface-2 p-4">
              <p className="text-xs text-muted">{t('col_total')}</p>
              <p className="tabular mt-1 text-xl font-bold text-ink">{money(o.total, o.currency)}</p>
              <p className="text-xs text-muted">{o.payment_method === 'cod' ? t('pay_cod') : t('pay_transfer')}{o.payment_status === 'paid' ? ` · ${t('paid')}` : ''}</p>
            </div>
            <div className="rounded-card border border-line bg-surface-2 p-4">
              <p className="text-xs text-muted">{t('col_risk')}</p>
              <p className="mt-1"><Badge tone={RISK_TONE[riskLevel(o.risk_score)]}>{t(`risk_${riskLevel(o.risk_score)}` as keyof M)} · <span className="tabular">{o.risk_score}</span></Badge></p>
              <p className="mt-1 text-xs text-muted">{data?.blocked ? t('reason_blocklist') : ''}</p>
            </div>
          </div>

          {(o.reply_text || o.rescheduled_to) && (
            <div className="grid gap-3 sm:grid-cols-2">
              {o.reply_text && (
                <div>
                  <p className="mb-1 text-xs font-medium text-muted">{t('detail_reply')}</p>
                  <p className="flex items-start gap-2 rounded-2xl rounded-ss-sm bg-chip px-3 py-2 text-sm text-chip-ink"><ChatBubbleLeftEllipsisIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{o.reply_text}</p>
                </div>
              )}
              {o.rescheduled_to && (
                <div>
                  <p className="mb-1 text-xs font-medium text-muted">{t('detail_new_date')}</p>
                  <p className="text-sm font-semibold text-ink">{o.rescheduled_to}</p>
                </div>
              )}
            </div>
          )}

          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">{t('detail_items')}</h3>
              {o.items?.length ? (
                <ul className="divide-y divide-line-soft rounded-card border border-line text-sm">
                  {o.items.map((i, k) => (
                    <li key={k} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="min-w-0 truncate text-body">{i.quantity && i.quantity !== 1 ? <span className="tabular text-muted">{i.quantity} × </span> : null}{i.name}</span>
                      {i.price ? <span className="tabular shrink-0 text-muted">{money(i.price, o.currency)}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">—</p>}
              {o.shipping_address && (<><h3 className="mb-1 mt-4 text-sm font-semibold text-ink">{t('detail_address')}</h3><p className="text-sm text-body">{o.shipping_address}</p></>)}
              <h3 className="mb-2 mt-4 text-sm font-semibold text-ink">{t('detail_risk')}</h3>
              {(o.risk_reasons || []).length ? (
                <ul className="flex flex-col gap-1.5">
                  {o.risk_reasons.map(r => (
                    <li key={r} className="flex items-center gap-2 text-sm text-body">
                      {r === 'trusted_customer' ? <CheckCircleIcon className="h-4 w-4 text-success" aria-hidden="true" /> : <ShieldExclamationIcon className="h-4 w-4 text-warning" aria-hidden="true" />}
                      {t(`reason_${r}` as keyof M)}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">{t('detail_no_risk')}</p>}
              {o.source !== 'api' && o.source !== 'manual' && (
                <>
                  <h3 className="mb-1 mt-4 text-sm font-semibold text-ink">{t('detail_store')}</h3>
                  <p className="flex items-center gap-2 text-sm text-body"><BuildingStorefrontIcon className="h-4 w-4 text-muted" aria-hidden="true" />{t(`store_${o.store_sync_status}` as keyof M)}</p>
                  {o.store_sync_error && <p className="mt-1 text-xs text-danger" dir="ltr">{o.store_sync_error}</p>}
                </>
              )}
            </div>
            <div>
              <h3 className="mb-3 text-sm font-semibold text-ink">{tc('timeline')}</h3>
              <Timeline events={data?.events || []} label={evLabel} />
            </div>
          </div>

          {canEdit && (
            <div className="flex flex-col gap-3 border-t border-line pt-4">
              <Checkbox label={t('notify_customer')} checked={notify} onChange={e => setNotify(e.target.checked)} />
              <div className="flex flex-wrap gap-2">
                {!decided && <Button size="sm" icon={CheckCircleIcon} loading={act.isLoading && act.variables === 'confirm'} onClick={() => act.mutate('confirm')}>{t('act_confirm')}</Button>}
                {!decided && <Button size="sm" variant="danger-soft" icon={XCircleIcon} loading={act.isLoading && act.variables === 'cancel'} onClick={() => act.mutate('cancel')}>{t('act_cancel')}</Button>}
                {o.payment_status !== 'paid' && ['flagged', 'failed', 'pending', 'no_answer', 'not_required'].includes(o.status) && <Button size="sm" variant="secondary" icon={PaperAirplaneIcon} loading={act.isLoading && act.variables === 'send'} onClick={() => act.mutate('send')}>{t('act_send')}</Button>}
                {o.payment_status !== 'paid' && o.status === 'awaiting_reply' && <Button size="sm" variant="secondary" icon={PaperAirplaneIcon} loading={act.isLoading && act.variables === 'send'} onClick={() => act.mutate('send')}>{t('act_remind')}</Button>}
                {o.payment_status !== 'paid'
                  ? <Button size="sm" variant="secondary" icon={BanknotesIcon} loading={act.isLoading && act.variables === 'mark_paid'} onClick={() => act.mutate('mark_paid')}>{t('act_mark_paid')}</Button>
                  : <Button size="sm" variant="ghost" icon={BanknotesIcon} onClick={() => act.mutate('mark_unpaid')}>{t('act_mark_unpaid')}</Button>}
                {(o.store_sync_status === 'failed' || o.store_sync_status === 'pending') && <Button size="sm" variant="ghost" icon={ArrowPathIcon} loading={act.isLoading && act.variables === 'sync'} onClick={() => act.mutate('sync')}>{t('act_sync')}</Button>}
                {data?.blocked
                  ? <Button size="sm" variant="ghost" icon={NoSymbolIcon} onClick={() => act.mutate('unblock')}>{t('act_unblock')}</Button>
                  : <Button size="sm" variant="ghost" icon={NoSymbolIcon} className="text-danger" onClick={() => act.mutate('block')}>{t('act_block')}</Button>}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

/* ── New order ────────────────────────────────────────────────────────────── */

function NewOrderModal({ open, onClose, currency }: { open: boolean; onClose: () => void; currency: string }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const empty = { customer_name: '', phone: '', order_number: '', total: '', currency, shipping_address: '', items: '', payment_method: 'cod', send: true }
  const [f, setF] = useState(empty)
  useEffect(() => { if (open) setF({ ...empty, currency }) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const create = useMutation(() => axios.post('/api/crm/cod/orders', {
    customer_name: f.customer_name, phone: f.phone, order_number: f.order_number || undefined, total: Number(f.total), currency: f.currency,
    shipping_address: f.shipping_address, payment_method: f.payment_method, send_confirmation: f.send,
    items: f.items.split('\n').map(s => s.trim()).filter(Boolean).map(name => ({ name })),
  }), {
    onSuccess: () => { qc.invalidateQueries('crm-cod-orders'); toast.success(t('created')); onClose() },
    onError: (e: unknown) => void toast.error(errorText(e, { invalid_phone: t('err_invalid_phone'), invalid_order: t('err_invalid_order') }, tc('action_failed'))),
  })
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF(s => ({ ...s, [k]: e.target.value }))
  return (
    <Modal open={open} onClose={onClose} size="lg" icon={PlusIcon} title={t('form_title')} description={t('form_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="crm-order-form" loading={create.isLoading} disabled={!f.phone.trim() || f.total === ''}>{t('create')}</Button></>}>
      <form id="crm-order-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); create.mutate() }}>
        <Field label={t('f_name')}><Input value={f.customer_name} maxLength={200} onChange={set('customer_name')} /></Field>
        <Field label={t('f_phone')} hint={t('f_phone_hint')} required><Input dir="ltr" type="tel" value={f.phone} onChange={set('phone')} placeholder="+201001234567" /></Field>
        <Field label={t('f_number')}><Input dir="ltr" value={f.order_number} maxLength={60} onChange={set('order_number')} /></Field>
        <div className="grid grid-cols-[1fr_110px] gap-3">
          <Field label={t('f_total')} required><Input dir="ltr" type="number" min={0} step="0.01" value={f.total} onChange={set('total')} /></Field>
          <CurrencyField label={t('f_currency')} value={f.currency} onChange={currency => setF(s => ({ ...s, currency }))} placeholder="EGP" />
        </div>
        <Field label={t('f_payment')}>
          <Select value={f.payment_method} onChange={set('payment_method')} options={[{ value: 'cod', label: t('pay_cod') }, { value: 'transfer', label: t('pay_transfer') }]} />
        </Field>
        <Field label={t('f_address')}><Input value={f.shipping_address} maxLength={500} onChange={set('shipping_address')} /></Field>
        <div className="sm:col-span-2"><Field label={t('f_items')}><Textarea rows={3} value={f.items} onChange={set('items')} /></Field></div>
        <div className="sm:col-span-2"><Checkbox label={t('f_send')} checked={f.send} onChange={e => setF(s => ({ ...s, send: e.target.checked }))} /></div>
      </form>
    </Modal>
  )
}

/* ── Blocklist ────────────────────────────────────────────────────────────── */

function Blocklist({ canEdit }: { canEdit: boolean }) {
  const { t, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [phone, setPhone] = useState('')
  const [reason, setReason] = useState('')
  const { data, isLoading, isError, refetch } = useQuery<{ entries: { id: string; phone: string; reason: string | null; created_at: string }[] }>('crm-cod-blocklist', () => axios.get('/api/crm/cod/blocklist').then(r => r.data))
  const add = useMutation(() => axios.post('/api/crm/cod/blocklist', { phone, reason }), {
    onSuccess: () => { qc.invalidateQueries('crm-cod-blocklist'); setPhone(''); setReason(''); toast.success(t('bl_added')) },
    onError: (e: unknown) => void toast.error(errorText(e, { invalid_phone: t('err_invalid_phone') }, tc('action_failed'))),
  })
  const remove = useMutation((id: string) => axios.delete(`/api/crm/cod/blocklist?id=${id}`), {
    onSuccess: () => { qc.invalidateQueries('crm-cod-blocklist'); toast.success(t('bl_removed')) },
    onError: (e: unknown) => void toast.error(errorText(e, {}, tc('action_failed'))),
  })
  return (
    <Card padding="none">
      <CardHeader title={t('bl_title')} subtitle={t('bl_desc')} icon={NoSymbolIcon} divider />
      {canEdit && (
        <form className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-end sm:px-6" onSubmit={e => { e.preventDefault(); add.mutate() }}>
          <Field label={t('bl_phone')} className="sm:w-64"><Input dir="ltr" type="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+201001234567" /></Field>
          <Field label={t('bl_reason')} className="flex-1"><Input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></Field>
          <Button type="submit" icon={NoSymbolIcon} loading={add.isLoading} disabled={!phone.trim()}>{t('bl_add')}</Button>
        </form>
      )}
      {isError ? <LoadError onRetry={() => refetch()} /> : (
        <DataTable rows={data?.entries} loading={isLoading} rowKey={r => r.id} minWidth={520} caption={t('bl_title')}
          empty={<EmptyState size="sm" icon={NoSymbolIcon} title={t('bl_empty')} description={t('bl_empty_desc')} />}
          columns={[
            { key: 'phone', header: t('bl_col_phone'), cell: r => <span dir="ltr" className="tabular font-medium text-ink">+{r.phone}</span> },
            { key: 'reason', header: t('bl_col_reason'), cell: r => <span className="text-sm text-body">{r.reason || '—'}</span> },
            { key: 'date', header: t('bl_col_date'), cell: r => <span className="text-[13px] text-muted">{fmtDate(r.created_at)}</span>, hideBelow: 'sm' },
            ...(canEdit ? [{ key: 'x', header: <span className="sr-only">{tc('delete')}</span>, align: 'end' as const, cell: (r: { id: string }) => <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={tc('delete')} loading={remove.isLoading && remove.variables === r.id} onClick={() => remove.mutate(r.id)} /> }] : []),
          ]} />
      )}
    </Card>
  )
}

/* ── Settings ─────────────────────────────────────────────────────────────── */

interface CodSettings {
  enabled: boolean; sources: { woocommerce: boolean; wix: boolean; api: boolean }; wix_unpaid_as_cod: boolean; instance_id: string | null
  language: string; default_country_code: string; message: Partial<Record<LangId, string>>; allow_reschedule: boolean
  reminder_after_minutes: number; auto_cancel_after_hours: number; no_answer_action: 'cancel' | 'flag'; flag_high_risk: boolean
  template_name: string; template_language: string; push_to_store: boolean
  woo_status_confirmed: string; woo_status_cancelled: string; woo_status_no_answer: string; cost_per_failed_delivery: number; currency: string
}

function SettingsTab({ canEdit }: { canEdit: boolean }) {
  const { t, lang } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch, error } = useQuery<{ settings: CodSettings; woo: { store_url: string; consumer_key: string; has_secret: boolean } }>('crm-cod-settings', () => axios.get('/api/crm/settings?section=cod').then(r => r.data), { retry: false })
  const { data: inst } = useQuery<{ instances?: { id: string; name?: string; display_name?: string; phone_number?: string }[] }>('crm-instances', () => axios.get('/api/whatsapp/instances').then(r => r.data), { staleTime: 60000 })
  const [s, setS] = useState<CodSettings | null>(null)
  const [woo, setWoo] = useState({ store_url: '', consumer_key: '', consumer_secret: '' })
  const [msgLang, setMsgLang] = useState<LangId>((LANG_IDS as readonly string[]).includes(lang) ? lang as LangId : 'ar')
  useEffect(() => { if (data) { setS(data.settings); setWoo({ store_url: data.woo.store_url, consumer_key: data.woo.consumer_key, consumer_secret: '' }) } }, [data])
  const [bad, setBad] = useState<string | null>(null)
  const save = useMutation(() => axios.put('/api/crm/settings', { section: 'cod', settings: s, woo }), {
    onMutate: () => setBad(null),
    onSuccess: (r) => { qc.setQueryData('crm-cod-settings', r.data); qc.invalidateQueries('crm-cod-orders'); toast.success(tc('saved')) },
    onError: (e: unknown) => {
      const field = errorCode(e).replace(/^invalid_/, '')
      if (field === 'template_language' || field.startsWith('woo_status')) { setBad(field); document.getElementById(`cod-${field}`)?.focus() }
      toast.error(errorText(e, { invalid_template_language: t('err_template_language'), invalid_woo_status_confirmed: t('err_woo_status'), invalid_woo_status_cancelled: t('err_woo_status'), invalid_woo_status_no_answer: t('err_woo_status'), woo_url_invalid: t('err_woo_url'), woo_key_invalid: t('err_woo_key'), woo_secret_invalid: t('err_woo_secret') }, tc('save_failed')))
    },
  })
  if (errorCode(error) === 'not_migrated') return <NotReadyCard />
  if (isError) return <LoadError onRetry={() => refetch()} />
  if (isLoading || !s) return <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div>
  const up = (patch: Partial<CodSettings>) => setS(v => (v ? { ...v, ...patch } : v))
  const numbers = (inst?.instances || []).map(i => ({ value: i.id, label: `${i.display_name || i.name || ''}${i.phone_number ? ` · +${String(i.phone_number).replace(/\D/g, '')}` : ''}` }))
  const preview = COD_TEXTS.confirm_request[msgLang]
  return (
    <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save.mutate() }}>
      <fieldset disabled={!canEdit} className="grid gap-4 lg:grid-cols-2">
        <SettingsBlock title={t('s_bot')} icon={ChatBubbleLeftEllipsisIcon}>
          <Switch checked={s.enabled} onChange={v => up({ enabled: v })} label={t('s_enabled')} description={t('s_enabled_desc')} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('s_number')}><Select value={s.instance_id || ''} onChange={e => up({ instance_id: e.target.value || null })} options={[{ value: '', label: tc('any_number') }, ...numbers]} /></Field>
            <Field label={t('s_language')}><Select value={s.language} onChange={e => up({ language: e.target.value })} options={[{ value: 'auto', label: tc('lang_auto') }, ...LANG_IDS.map(l => ({ value: l, label: tc(`lang_${l}`) }))]} /></Field>
            <Field label={t('s_reminder')} hint={t('s_reminder_hint')}><Input type="number" dir="ltr" min={0} max={4320} value={s.reminder_after_minutes} onChange={e => up({ reminder_after_minutes: Number(e.target.value) })} /></Field>
            <Field label={t('s_timeout')} hint={t('s_timeout_hint')}><Input type="number" dir="ltr" min={0} max={336} value={s.auto_cancel_after_hours} onChange={e => up({ auto_cancel_after_hours: Number(e.target.value) })} /></Field>
            <Field label={t('s_no_answer')}><Select value={s.no_answer_action} onChange={e => up({ no_answer_action: e.target.value as 'cancel' | 'flag' })} options={[{ value: 'flag', label: t('s_no_answer_flag') }, { value: 'cancel', label: t('s_no_answer_cancel') }]} /></Field>
            <Field label={t('s_country')} hint={t('s_country_hint')}><Input dir="ltr" inputMode="numeric" maxLength={4} startAdornment="+" value={s.default_country_code} onChange={e => up({ default_country_code: e.target.value.replace(/\D/g, '') })} /></Field>
          </div>
          <Switch checked={s.allow_reschedule} onChange={v => up({ allow_reschedule: v })} label={t('s_reschedule')} />
          <Switch checked={s.flag_high_risk} onChange={v => up({ flag_high_risk: v })} label={t('s_flag_high')} description={t('s_flag_high_desc')} />
        </SettingsBlock>

        <SettingsBlock title={t('s_message')} description={t('s_message_desc')} icon={DocumentTextIcon}>
          <Tabs variant="segmented" size="sm" value={msgLang} onChange={v => setMsgLang(v as LangId)} aria-label={t('s_language')} tabs={LANG_IDS.map(l => ({ id: l, label: tc(`lang_${l}`) }))} />
          <Field label={tc(`lang_${msgLang}`)} hint={tc('placeholders', { list: '{{name}} {{order_number}} {{total}} {{items}} {{store}}' })}>
            <Textarea rows={6} maxLength={1000} showCount dir={msgLang === 'ar' ? 'rtl' : 'ltr'} placeholder={preview} value={s.message[msgLang] || ''} onChange={e => up({ message: { ...s.message, [msgLang]: e.target.value } })} />
          </Field>
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">{t('s_message_default')}</p>
            <div dir={msgLang === 'ar' ? 'rtl' : 'ltr'} className="whitespace-pre-line rounded-2xl rounded-se-sm bg-chip px-4 py-3 text-[13px] leading-relaxed text-chip-ink">{(s.message[msgLang] || preview).replace(/\{\{items\}\}/g, '')}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[COD_TEXTS.btn_confirm[msgLang], COD_TEXTS.btn_cancel[msgLang], ...(s.allow_reschedule ? [COD_TEXTS.btn_reschedule[msgLang]] : [])].map(b => (
                <span key={b} className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-link">{b}</span>
              ))}
            </div>
          </div>
        </SettingsBlock>

        <SettingsBlock title={t('s_template')} description={t('s_template_desc')} icon={ClockIcon}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('s_template_name')}><Input dir="ltr" value={s.template_name} placeholder="cod_order_confirmation" onChange={e => up({ template_name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} /></Field>
            <Field id="cod-template_language" label={t('s_template_lang')} error={bad === 'template_language' ? t('err_template_language') : undefined}><Input dir="ltr" value={s.template_language} placeholder="ar" maxLength={10} onChange={e => up({ template_language: e.target.value })} /></Field>
          </div>
        </SettingsBlock>

        <SettingsBlock title={t('s_sources')} icon={ShoppingBagIcon}>
          <Switch checked={s.sources.woocommerce} onChange={v => up({ sources: { ...s.sources, woocommerce: v } })} label={t('s_src_woo')} />
          <Switch checked={s.sources.wix} onChange={v => up({ sources: { ...s.sources, wix: v } })} label={t('s_src_wix')} />
          {s.sources.wix && <Checkbox label={t('s_wix_unpaid')} checked={s.wix_unpaid_as_cod} onChange={e => up({ wix_unpaid_as_cod: e.target.checked })} />}
          <Switch checked={s.sources.api} onChange={v => up({ sources: { ...s.sources, api: v } })} label={t('s_src_api')} />
          <div className="border-t border-line pt-4"><Switch checked={s.push_to_store} onChange={v => up({ push_to_store: v })} label={t('s_store')} description={t('s_push')} /></div>
        </SettingsBlock>

        <SettingsBlock title={t('s_woo')} description={t('s_woo_desc')} icon={BuildingStorefrontIcon}>
          <Field label={t('s_woo_url')}><Input dir="ltr" type="url" placeholder="https://shop.example.com" value={woo.store_url} onChange={e => setWoo(w => ({ ...w, store_url: e.target.value }))} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('s_woo_key')}><Input dir="ltr" autoComplete="off" value={woo.consumer_key} placeholder="ck_…" onChange={e => setWoo(w => ({ ...w, consumer_key: e.target.value }))} /></Field>
            <Field label={t('s_woo_secret')} hint={data?.woo.has_secret ? t('s_woo_secret_saved') : undefined}><Input dir="ltr" type="password" autoComplete="new-password" value={woo.consumer_secret} placeholder={data?.woo.has_secret ? '••••••••' : 'cs_…'} onChange={e => setWoo(w => ({ ...w, consumer_secret: e.target.value }))} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="cod-woo_status_confirmed" label={t('s_woo_status_ok')} error={bad === 'woo_status_confirmed' ? t('err_woo_status') : undefined}><Input dir="ltr" value={s.woo_status_confirmed} onChange={e => up({ woo_status_confirmed: e.target.value })} /></Field>
            <Field id="cod-woo_status_cancelled" label={t('s_woo_status_cancel')} error={bad === 'woo_status_cancelled' ? t('err_woo_status') : undefined}><Input dir="ltr" value={s.woo_status_cancelled} onChange={e => up({ woo_status_cancelled: e.target.value })} /></Field>
            <Field id="cod-woo_status_no_answer" label={t('s_woo_status_hold')} error={bad === 'woo_status_no_answer' ? t('err_woo_status') : undefined}><Input dir="ltr" value={s.woo_status_no_answer} onChange={e => up({ woo_status_no_answer: e.target.value })} /></Field>
          </div>
        </SettingsBlock>

        <SettingsBlock title={t('s_savings')} icon={CurrencyDollarIcon}>
          <div className="grid grid-cols-[1fr_120px] gap-3">
            <Field label={t('s_cost')} hint={t('s_cost_hint')}><Input type="number" dir="ltr" min={0} step="0.01" value={s.cost_per_failed_delivery} onChange={e => up({ cost_per_failed_delivery: Number(e.target.value) })} /></Field>
            <CurrencyField label={t('s_currency')} placeholder="EGP" value={s.currency} onChange={currency => up({ currency })} />
          </div>
        </SettingsBlock>
      </fieldset>
      {canEdit && (
        <div className="sticky bottom-3 z-10 flex justify-end">
          <Button type="submit" loading={save.isLoading} className="shadow-card">{tc('save')}</Button>
        </div>
      )}
    </form>
  )
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default function CodPage() {
  const { t, fmtNumber, fmtRelative, locale } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const canEdit = usePermissions().can('orders', 'edit')
  const [tab, setTab] = useState('orders')
  const [range, setRange] = useState<RangeId>('30')
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  useEffect(() => { const h = setTimeout(() => { setQ(search); setPage(0) }, 300); return () => clearTimeout(h) }, [search])
  const { data, isLoading, isError, refetch, error } = useQuery<OrdersResponse>(['crm-cod-orders', range, filter, q, page],
    () => axios.get('/api/crm/cod/orders', { params: { days: range, status: filter === 'all' ? '' : filter, q, page } }).then(r => r.data),
    { keepPreviousData: true, retry: false })
  const k = data?.kpis
  const decided = k ? k.confirmed + k.cancelled + k.noAnswer : 0
  const cur = data?.currency || ''
  const labels = useMemo(() => (data?.daily || []).map(d => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(`${d.date}T12:00:00`))), [data?.daily, locale])
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const notReady = errorCode(error) === 'not_migrated'

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={canEdit ? (<>
            <Button variant="secondary" icon={Cog6ToothIcon} onClick={() => setTab('settings')}>{tc('settings')}</Button>
            <Button icon={PlusIcon} onClick={() => setNewOpen(true)}>{t('new_order')}</Button>
          </>) : undefined}>
          <Tabs idPrefix="cod" value={tab} onChange={setTab} tabs={[
            { id: 'orders', label: t('tab_orders'), count: data?.kpis.orders },
            { id: 'blocklist', label: t('tab_blocklist') },
            { id: 'settings', label: t('tab_settings') },
          ]} />
        </PageHeader>
        {!canEdit && <p className="rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-muted">{tc('view_only')}</p>}

        {notReady ? <NotReadyCard /> : data && !data.plan.allowed ? <LockedCard /> : tab === 'settings' ? <SettingsTab canEdit={canEdit} /> : tab === 'blocklist' ? <Blocklist canEdit={canEdit} /> : (
          <>
            {data && !data.enabled && (
              <Card variant="gradient" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold text-[#04282C]">{t('off_title')}</h2>
                  <p className="text-sm text-[#04282C]/80">{t('off_desc')}</p>
                </div>
                {canEdit && <Button variant="dark" icon={Cog6ToothIcon} onClick={() => setTab('settings')}>{t('off_action')}</Button>}
              </Card>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <RangeTabs value={range} onChange={v => { setRange(v); setPage(0) }} />
              {data && <PlanUsage used={data.plan.used} limit={data.plan.limit} />}
            </div>
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard loading={isLoading} icon={CheckCircleIcon} label={t('kpi_rate')}
                value={k?.confirmationRate === null || !k ? '—' : `${fmtNumber(k.confirmationRate)}%`}
                sub={k && decided ? t('kpi_rate_sub', { confirmed: fmtNumber(k.confirmed), decided: fmtNumber(decided) }) : t('kpi_rate_none')}
                progress={k?.confirmationRate ?? undefined} />
              <StatCard loading={isLoading} icon={ShoppingBagIcon} label={t('kpi_confirmed_value')} value={<MoneyTotals totals={k?.confirmedTotals} currency={cur} />} sub={t('kpi_confirmed_sub', { n: fmtNumber(k?.confirmed ?? 0) })} subTone="success" />
              <StatCard loading={isLoading} icon={XCircleIcon} label={t('kpi_cancelled')} value={fmtNumber((k?.cancelled ?? 0) + (k?.noAnswer ?? 0))} sub={t('kpi_cancelled_sub', { value: k?.cancelledTotals.length ? k.cancelledTotals.map(m => money(m.amount, m.currency)).join(' + ') : money(0, cur) })} />
              <StatCard loading={isLoading} icon={BanknotesIcon} label={t('kpi_saved')} value={money(k?.moneySaved ?? 0, cur)} sub={k && k.moneySaved > 0 ? t('kpi_saved_sub') : t('kpi_saved_setup')} subTone={k && k.moneySaved > 0 ? 'success' : 'muted'} />
              <StatCard loading={isLoading} icon={ClockIcon} label={t('kpi_waiting')} value={fmtNumber(k?.awaiting ?? 0)} sub={t('kpi_waiting_sub', { n: fmtNumber((k?.flagged ?? 0) + (k?.failed ?? 0)) })} subTone={k && k.flagged + k.failed > 0 ? 'warning' : 'muted'} />
            </div>

            <Card>
              <CardHeader title={t('chart_title')} />
              {isLoading ? <Skeleton className="h-52 w-full" /> : (
                <AreaChart height={200} labels={labels} ariaLabel={t('chart_aria')} series={[
                  { name: t('chart_confirmed'), data: (data?.daily || []).map(d => d.confirmed) },
                  { name: t('chart_cancelled'), data: (data?.daily || []).map(d => d.cancelled), color: '#F28B9B', fill: false },
                  { name: t('chart_waiting'), data: (data?.daily || []).map(d => d.waiting), color: '#F5C26B', fill: false },
                ]} />
              )}
            </Card>

            <Card padding="none">
              <div className="flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
                <Tabs variant="pills" size="sm" value={filter} onChange={v => { setFilter(v); setPage(0) }} aria-label={t('filter_aria')} tabs={[
                  { id: 'all', label: t('filter_all') }, { id: 'waiting', label: t('filter_waiting') }, { id: 'confirmed', label: t('filter_confirmed') },
                  { id: 'cancelled', label: t('filter_cancelled') }, { id: 'attention', label: t('filter_attention') },
                ]} />
                <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} size="sm" wrapperClassName="w-full lg:w-72" aria-label={t('search_aria')} />
              </div>
              {q && <p className="px-5 pb-3 text-xs text-muted sm:px-6">{t('search_all')}</p>}
              {isError ? <LoadError onRetry={() => refetch()} /> : (
                <DataTable<Order> rows={data?.orders} loading={isLoading} rowKey={o => o.id} minWidth={760} caption={t('tab_orders')} onRowClick={o => setOpenId(o.id)}
                  empty={filter !== 'all' || q
                    ? <EmptyState size="sm" icon={ShoppingBagIcon} title={t('empty_filtered')} description={t('empty_filtered_desc')} />
                    : <EmptyState icon={ShoppingBagIcon} title={t('empty_title')} description={t('empty_desc')} action={canEdit ? <Button icon={PlusIcon} onClick={() => setNewOpen(true)}>{t('new_order')}</Button> : undefined} />}
                  columns={[
                    { key: 'order', header: t('col_order'), cell: o => (
                      <div className="min-w-0">
                        <p className="font-semibold text-ink" dir="ltr">#{o.order_number || o.id.slice(0, 8)}</p>
                        <p className="text-xs text-muted">{t(`source_${o.source}` as keyof M)}</p>
                      </div>
                    ) },
                    { key: 'customer', header: t('col_customer'), cell: o => (
                      <div className="min-w-0">
                        <p className="max-w-[200px] truncate text-ink" dir="auto">{o.customer_name || '—'}</p>
                        <p className="tabular text-xs text-muted" dir="ltr">+{o.phone}</p>
                      </div>
                    ) },
                    { key: 'total', header: t('col_total'), align: 'end', cell: o => (
                      <div className="text-end">
                        <p className="tabular font-semibold text-ink">{money(o.total, o.currency)}</p>
                        {o.payment_status === 'paid' && <p className="text-xs text-success">{t('paid')}</p>}
                      </div>
                    ) },
                    { key: 'status', header: t('col_status'), cell: o => <Badge size="sm" dot tone={STATUS_TONE[o.status] || 'neutral'} pulse={o.status === 'awaiting_reply'}>{t(`st_${o.status}` as keyof M)}</Badge> },
                    { key: 'risk', header: t('col_risk'), hideBelow: 'md', cell: o => <span className={cn('text-xs font-medium', riskLevel(o.risk_score) === 'high' ? 'text-danger' : riskLevel(o.risk_score) === 'medium' ? 'text-warning' : 'text-muted')}>{t(`risk_${riskLevel(o.risk_score)}` as keyof M)}</span> },
                    { key: 'created', header: t('col_created'), hideBelow: 'sm', cell: o => <span className="text-[13px] text-muted">{fmtRelative(o.created_at)}</span> },
                  ]} />
              )}
              {data && pages > 1 && (
                <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 sm:px-6">
                  <p className="text-xs text-muted">{tc('page_of', { page: fmtNumber(page + 1), pages: fmtNumber(pages) })}</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(p => p - 1)}>{tc('prev')}</Button>
                    <Button size="sm" variant="secondary" disabled={page + 1 >= pages} onClick={() => setPage(p => p + 1)}>{tc('next')}</Button>
                  </div>
                </div>
              )}
            </Card>
          </>
        )}
      </div>
      <OrderModal orderId={openId} onClose={() => setOpenId(null)} canEdit={canEdit} />
      <NewOrderModal open={newOpen} onClose={() => setNewOpen(false)} currency={data?.currency || ''} />
    </DashboardLayout>
  )
}
