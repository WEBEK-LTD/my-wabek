import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, BanknotesIcon, ChatBubbleLeftRightIcon, CheckCircleIcon, ClipboardDocumentIcon, CreditCardIcon,
  DocumentTextIcon, MapPinIcon, PaperAirplaneIcon, PencilSquareIcon, ShieldCheckIcon, ShoppingBagIcon, TruckIcon, UserIcon, XMarkIcon,
  CalendarDaysIcon, ArrowTopRightOnSquareIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, CardHeader, Checkbox, Dropdown, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { CommerceGate, OrderStatusBadge, PaymentStatusBadge, ProductThumb, apiErr, labelOf, moneyStep, useMoney } from '@/components/commerce/shared'
import { TotalsList } from '@/components/commerce/OrderFormModal'
import { useT } from '@/lib/i18n-local'
import { mapsUrl } from '@/lib/commerce/geo'
import { roundMoney } from '@/lib/commerce/money'
import type { OrderRow, OrderItemRow } from '@/lib/commerce/orders'
import messages from '@/locales/dashboard/commerce/orders'
import common from '@/locales/dashboard/commerce/common'
import { localDay } from '@/lib/reports/core/dates'
import { deviceTimeZone } from '@/lib/timezones'
import { sendErrorText } from '@/lib/send-error-text'

interface Payment { id: string; provider: string; method: string | null; amount: number; currency: string; status: string; url: string | null; reference_code: string | null; expires_at: string | null; paid_at: string | null; created_at: string; installment_id: string | null }
interface Installment { id: string; seq: number; amount: number; open_amount: number; currency: string; due_date: string; status: string; paid_at: string | null; reminder_count: number }
interface OrderEvent { id: string; type: string; from_value: string | null; to_value: string | null; actor_id: string | null; details: Record<string, any>; created_at: string }
interface Detail {
  order: OrderRow; items: OrderItemRow[]; events: OrderEvent[]; payments: Payment[]; installments: Installment[]
  zone: { id: string; name: string } | null; has_zones: boolean; actors: Record<string, string>; next_statuses: string[]; hold: 'approval_pending' | 'approval_rejected' | null; can_approve: boolean
}
interface Methods { providers: { provider: string; methods: string[]; currencies: string[]; verified: boolean }[]; manual: string[] }

const today = () => localDay(Date.now(), deviceTimeZone())

export default function OrderDetailPage() {
  const router = useRouter()
  const id = String(router.query.id || '')
  const { t, fmtDateTime, fmtDate, fmtNumber, lang: uiLang } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('commerce', 'edit')
  const [statusTo, setStatusTo] = useState<string | null>(null)
  const [payOpen, setPayOpen] = useState<{ installmentId?: string } | null>(null)
  const [recordOpen, setRecordOpen] = useState(false)
  const [instOpen, setInstOpen] = useState(false)
  const [addrOpen, setAddrOpen] = useState(false)
  const [notes, setNotes] = useState<string | null>(null)

  const { data, isLoading, isError, error, refetch } = useQuery<Detail, { response?: { status?: number } }>(['commerce-order', id], () => axios.get(`/api/commerce/orders/${id}`).then(r => r.data), { enabled: !!id, retry: false })
  const refresh = (d?: Detail) => { if (d) qc.setQueryData(['commerce-order', id], d); else qc.invalidateQueries(['commerce-order', id]); qc.invalidateQueries('commerce-orders') }
  const patch = useMutation((body: Record<string, unknown>) => axios.patch(`/api/commerce/orders/${id}`, body).then(r => r.data as Detail), {
    onSuccess: (d) => refresh(d),
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const sendSummary = useMutation(() => axios.post(`/api/commerce/orders/${id}/send`), {
    onSuccess: () => { toast.success(t('summary_sent')); refresh() },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const paymentAction = useMutation(({ pid, action }: { pid: string; action?: string }) => axios.post(`/api/commerce/payments/${pid}`, action ? { action } : {}), {
    onSuccess: (_r, v) => { toast.success(v.action ? tc('saved') : t('payment_recorded')); refresh() },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })

  const order = data?.order
  const lang = order ? order.language : 'en'
  const statusLabel = (s: string) => tc(`st_${s}` as 'st_new')
  const methodLabel = (m: string | null) => (m ? labelOf(tc, 'pay', m) : '—')
  const paidBy = (p: { provider: string; method: string | null }) => [labelOf(tc, 'prov', p.provider), ...(p.method ? [methodLabel(p.method)] : [])].join(' · ')

  const eventText = (e: OrderEvent) => {
    switch (e.type) {
      case 'created': return t('ev_created')
      case 'status': return t('ev_status', { from: statusLabel(String(e.from_value)), to: statusLabel(String(e.to_value)) })
      case 'payment': return t('ev_payment', { to: e.to_value === 'link' ? paidBy({ provider: e.details.provider, method: e.details.method }) : e.to_value && ['unpaid', 'pending', 'paid', 'partially_paid', 'failed', 'expired', 'refunded'].includes(e.to_value) ? (e.to_value === 'expired' ? t('pst_expired') : tc(`ps_${e.to_value}` as 'ps_paid')) : String(e.to_value) })
      case 'notification': return e.details?.ok === false ? t('ev_notification_failed', { error: sendErrorText(String(e.details?.error || ''), uiLang) }) : t('ev_notification', { to: e.to_value === 'summary' ? t('f_summary') : e.to_value?.startsWith('installment_') ? t('ev_installment_reminder') : statusLabel(String(e.to_value)) })
      case 'address': return t('ev_address')
      case 'approval': return e.to_value === 'approved' ? t('approved') : e.details?.total === undefined || !order ? t('rejected') : t('ev_rejected', { pct: fmtNumber(Number(e.details.discount_pct)), from: money(e.details.from_total, order.currency), to: money(e.details.total, order.currency) })
      case 'full_price': return t('ev_full_price')
      case 'installments': return t('ev_installments', { to: e.to_value === 'created' ? t('inst_created') : t('inst_removed') })
      default: return t('ev_note')
    }
  }

  const payable = !!data && !!order && !data.hold && !['paid', 'refunded'].includes(order.payment_status) && !['cancelled', 'returned'].includes(order.status)
  const totals = useMemo(() => order ? ({ subtotal: Number(order.subtotal), discountTotal: Number(order.discount_total), vatTotal: Number(order.vat_total), deliveryFee: Number(order.delivery_fee), total: Number(order.total) }) : null, [order])

  return (
    <DashboardLayout title={order ? t('order_n', { number: order.number }) : t('title')}>
      <CommerceGate>
        {() => isLoading ? (
          <div className="flex flex-col gap-4"><Skeleton className="h-20 w-full max-w-lg" /><div className="grid gap-4 lg:grid-cols-[1fr_340px]"><Skeleton className="h-96" /><Skeleton className="h-96" /></div></div>
        ) : isError || !data || !order ? (
          error?.response?.status === 404
            ? <EmptyState variant="card" icon={ShoppingBagIcon} title={t('not_found')} description={t('not_found_desc')} action={<Button variant="secondary" href="/dashboard/commerce/orders">{t('back_orders')}</Button>} />
            : <Card><LoadError onRetry={() => refetch()} /></Card>
        ) : (
          <div className="flex flex-col gap-6">
            <PageHeader eyebrow={tc('eyebrow')} back={{ href: '/dashboard/commerce/orders', label: t('back_orders') }}
              title={t('order_n', { number: order.number })}
              description={<span className="flex flex-wrap items-center gap-2">
                <OrderStatusBadge status={order.status} /><PaymentStatusBadge status={order.payment_status} />
                <span className="text-sm text-muted">{t('placed', { date: fmtDateTime(order.created_at) })} · {t('via', { source: labelOf(tc, 'src', order.source) })}</span>
              </span>}
              actions={canEdit ? <>
                {!data.hold && <Button variant="secondary" icon={PaperAirplaneIcon} loading={sendSummary.isLoading} onClick={() => sendSummary.mutate()}>{t('send_summary')}</Button>}
                {data.next_statuses.length > 0 && (
                  <Dropdown label={t('move_to')} align="end"
                    trigger={<span className="inline-flex h-11 items-center gap-2 rounded-btn bg-[#04282C] px-4 text-sm font-semibold text-[#EAF7F5] dark:bg-[#EAF7F5] dark:text-[#04282C]"><ArrowPathIcon className="h-4 w-4" aria-hidden="true" />{t('move_to')}</span>}
                    items={data.next_statuses.map(s => ({ label: statusLabel(s), onClick: () => setStatusTo(s), danger: s === 'cancelled' || s === 'returned' }))} />
                )}
              </> : <Badge>{tc('view_only')}</Badge>} />

            {order.approval_status === 'pending' && (
              <div className="flex flex-col gap-3 rounded-card border border-warning/30 bg-warning-bg p-4 sm:flex-row sm:items-center" role="status">
                <ShieldCheckIcon className="h-6 w-6 shrink-0 text-warning" aria-hidden="true" />
                <p className="flex-1 text-sm text-warning">{t('approval_banner', { pct: fmtNumber(Number(order.discount_pct)) })}</p>
                {data.can_approve && <div className="flex gap-2">
                  <Button size="sm" variant="danger-soft" icon={XMarkIcon} loading={patch.isLoading} onClick={() => patch.mutate({ approval: 'reject' }, { onSuccess: () => { toast.success(t('rejected')) } })}>{t('reject')}</Button>
                  <Button size="sm" icon={CheckCircleIcon} loading={patch.isLoading} onClick={() => patch.mutate({ approval: 'approve' }, { onSuccess: () => { toast.success(t('approved')) } })}>{t('approve')}</Button>
                </div>}
              </div>
            )}
            {data.hold === 'approval_rejected' && (
              <div className="flex flex-col gap-3 rounded-card border border-warning/30 bg-warning-bg p-4 sm:flex-row sm:items-center" role="status">
                <ShieldCheckIcon className="h-6 w-6 shrink-0 text-warning" aria-hidden="true" />
                <p className="flex-1 text-sm text-warning">{t('rejected_banner')}</p>
                {canEdit && <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="danger-soft" icon={XMarkIcon} onClick={() => setStatusTo('cancelled')}>{t('cancel_order')}</Button>
                  <Button size="sm" icon={CheckCircleIcon} loading={patch.isLoading} onClick={() => patch.mutate({ approval: 'full_price' }, { onSuccess: () => { toast.success(t('ev_full_price')) } })}>{t('full_price')}</Button>
                </div>}
              </div>
            )}

            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="flex min-w-0 flex-col gap-5">
                <Card padding="none" className="overflow-hidden">
                  <CardHeader title={t('items_title')} icon={ShoppingBagIcon} divider />
                  <ul className="divide-y divide-line-soft">
                    {data.items.map(i => (
                      <li key={i.id} className="flex items-center gap-3 px-5 py-3">
                        <ProductThumb src={i.image_url} alt="" className="h-12 w-12" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-ink" dir="auto">{i.name}</p>
                          <p className="tabular flex flex-wrap gap-x-2 text-xs text-muted">{i.sku && <bdi dir="ltr">{i.sku}</bdi>}<span>{fmtNumber(i.quantity)} × {money(i.unit_price, order.currency)}</span></p>
                        </div>
                        <span className="tabular font-semibold text-ink">{money(i.line_total, order.currency)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="border-t border-line bg-surface-2 px-5 py-4">
                    {totals && <TotalsList totals={totals} currency={order.currency} includeVat={order.prices_include_vat} paid={Number(order.amount_paid)} />}
                    {Number(order.discount_pct) > 0 && <p className="mt-1 text-xs text-muted">{t('discount')}: {fmtNumber(Number(order.discount_pct))}%</p>}
                  </div>
                </Card>

                <Card padding="none">
                  <CardHeader title={t('payments_title')} icon={CreditCardIcon} divider />
                  {canEdit && payable && (
                    <div className="flex flex-wrap gap-2 border-b border-line-soft px-5 py-3">
                      <Button size="sm" icon={CreditCardIcon} onClick={() => setPayOpen({})}>{t('request_payment')}</Button>
                      <Button size="sm" variant="secondary" icon={BanknotesIcon} onClick={() => setRecordOpen(true)}>{t('record_payment')}</Button>
                    </div>
                  )}
                  {data.payments.length === 0 ? <p className="px-5 py-6 text-sm text-muted">{t('no_payments')}</p> : (
                    <ul className="divide-y divide-line-soft">
                      {data.payments.map(p => (
                        <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-ink">{paidBy(p)}</p>
                            <p className="text-xs text-muted">{fmtDateTime(p.created_at)}{p.expires_at && p.status === 'pending' ? ` · ${t('pay_expires', { date: fmtDateTime(p.expires_at) })}` : ''}</p>
                          </div>
                          {p.reference_code && <code dir="ltr" className="rounded-lg bg-surface-2 px-2 py-1 font-mono text-xs text-ink">{p.reference_code}</code>}
                          {p.url && p.status === 'pending' && <Button size="xs" variant="ghost" icon={ClipboardDocumentIcon} onClick={() => { navigator.clipboard?.writeText(p.url!); toast.success(tc('copied')) }}>{t('pay_link')}</Button>}
                          <span className="tabular font-semibold text-ink">{money(p.amount, p.currency)}</span>
                          <Badge size="sm" tone={p.status === 'paid' ? 'success' : p.status === 'pending' ? 'warning' : p.status === 'failed' ? 'danger' : 'neutral'}>{t(`pst_${p.status}` as 'pst_paid')}</Badge>
                          {canEdit && p.status === 'pending' && p.provider === 'manual' && (
                            <div className="flex w-full gap-2 sm:w-auto">
                              <Button size="xs" icon={CheckCircleIcon} loading={paymentAction.isLoading} onClick={() => paymentAction.mutate({ pid: p.id })}>{t('confirm_received')}</Button>
                              <Button size="xs" variant="ghost" onClick={() => paymentAction.mutate({ pid: p.id, action: 'cancel' })}>{t('cancel_request')}</Button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                <Card padding="none">
                  <CardHeader title={t('inst_title')} icon={CalendarDaysIcon} divider
                    action={canEdit && data.installments.some(i => i.status === 'due') ? <Button size="sm" variant="ghost" onClick={() => axios.delete(`/api/commerce/orders/${id}/installments`).then(() => { toast.success(t('inst_removed')); refresh() }).catch(e => toast.error(apiErr(e, tc('error_generic'))))}>{t('inst_remove')}</Button> : undefined} />
                  {data.installments.length === 0 ? (
                    <div className="flex flex-col items-start gap-3 px-5 py-5 sm:flex-row sm:items-center">
                      <p className="flex-1 text-sm text-muted">{t('inst_none')}</p>
                      {canEdit && payable && <Button size="sm" variant="secondary" icon={CalendarDaysIcon} onClick={() => setInstOpen(true)}>{t('inst_create')}</Button>}
                    </div>
                  ) : (
                    <ul className="divide-y divide-line-soft">
                      {data.installments.map(i => {
                        const overdue = i.status === 'due' && i.due_date < today()
                        return (
                          <li key={i.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                            <span className="tabular flex h-8 w-8 items-center justify-center rounded-full bg-surface-3 text-xs font-semibold text-ink">{fmtNumber(i.seq)}</span>
                            <div className="min-w-0 flex-1">
                              <p className="tabular font-medium text-ink">{money(i.amount, i.currency)}</p>
                              <p className="text-xs text-muted">{t('inst_due', { date: fmtDate(`${i.due_date}T12:00:00`) })}{i.status === 'due' && Number(i.open_amount) < Number(i.amount) ? ` · ${t('inst_open', { amount: money(i.open_amount, i.currency) })}` : ''}{i.reminder_count ? ` · ${t('inst_reminders', { n: fmtNumber(i.reminder_count) })}` : ''}</p>
                            </div>
                            <Badge size="sm" tone={i.status === 'paid' ? 'success' : i.status === 'cancelled' ? 'neutral' : overdue ? 'danger' : 'warning'}>{i.status === 'paid' ? t('inst_paid') : i.status === 'cancelled' ? t('pst_cancelled') : overdue ? t('inst_overdue') : t('pst_pending')}</Badge>
                            {canEdit && payable && Number(i.open_amount) > 0 && <Button size="xs" variant="secondary" onClick={() => setPayOpen({ installmentId: i.id })}>{t('inst_request')}</Button>}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </Card>

                <Card>
                  <CardHeader title={t('timeline')} icon={DocumentTextIcon} />
                  <ol className="relative mt-2 space-y-4 border-s border-line ps-5">
                    {data.events.map(e => (
                      <li key={e.id} className="relative">
                        <span className={cn('absolute -start-[27px] top-1 h-3 w-3 rounded-full border-2 border-surface', e.details?.ok === false ? 'bg-danger' : 'bg-brand-teal')} aria-hidden="true" />
                        <p className="text-sm text-ink">{eventText(e)}</p>
                        <p className="text-xs text-muted">{fmtDateTime(e.created_at)} · {e.actor_id ? t('ev_by', { name: data.actors[e.actor_id] || '—' }) : t('ev_system')}</p>
                      </li>
                    ))}
                  </ol>
                </Card>
              </div>

              <aside className="flex flex-col gap-5">
                <Card>
                  <CardHeader title={t('customer_title')} icon={UserIcon} />
                  <p className="mt-2 font-semibold text-ink">{order.customer_name || '—'}</p>
                  <p className="tabular text-sm text-muted" dir="ltr">+{order.customer_phone}</p>
                  <p className="mt-1 text-xs text-muted">{tc(`lang_${lang}` as 'lang_en')}</p>
                  {order.contact_id && <Button className="mt-4" fullWidth variant="secondary" icon={ChatBubbleLeftRightIcon} href={`/dashboard/chat?contact=${order.contact_id}`}>{t('open_chat')}</Button>}
                </Card>

                <Card>
                  <CardHeader title={t('delivery_title')} icon={TruckIcon}
                    action={canEdit ? <Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} aria-label={t('edit_address')} onClick={() => setAddrOpen(true)} /> : undefined} />
                  {order.address ? (
                    <div className="mt-2 space-y-2 text-sm">
                      {order.address.city && <p className="font-medium text-ink">{order.address.city}</p>}
                      {order.address.text && <p className="text-body">{order.address.text}</p>}
                      <p className="text-xs text-muted">{data.zone ? `${t('zone')}: ${data.zone.name}` : data.has_zones ? t('outside_zones') : t('f_fee')} · {money(order.delivery_fee, order.currency)}</p>
                      {order.address.lat !== undefined && order.address.lat !== null && order.address.lng !== undefined && order.address.lng !== null && (
                        <Button size="sm" variant="ghost" icon={MapPinIcon} iconEnd={ArrowTopRightOnSquareIcon} href={mapsUrl(Number(order.address.lat), Number(order.address.lng))} external>{t('map')}</Button>
                      )}
                    </div>
                  ) : <p className="mt-2 text-sm text-muted">{order.awaiting === 'address' ? t('awaiting_address') : t('no_address')}</p>}
                </Card>

                <Card>
                  <CardHeader title={t('reference')} icon={BanknotesIcon} />
                  <div className="mt-2 flex items-center gap-2">
                    <code dir="ltr" className="rounded-lg bg-surface-2 px-2.5 py-1.5 font-mono text-sm font-semibold text-ink">{order.payment_reference}</code>
                    <Button size="icon-sm" variant="ghost" icon={ClipboardDocumentIcon} aria-label={tc('copy')} onClick={() => { navigator.clipboard?.writeText(String(order.payment_reference)); toast.success(tc('copied')) }} />
                  </div>
                  <p className="mt-2 text-xs text-muted">{t('reference_hint')}</p>
                </Card>

                <Card>
                  <CardHeader title={t('notes_title')} icon={PencilSquareIcon} />
                  <Textarea className="mt-2" rows={3} value={notes ?? order.notes ?? ''} onChange={e => setNotes(e.target.value)} placeholder={t('f_notes_ph')} disabled={!canEdit} aria-label={t('notes_title')} />
                  {canEdit && notes !== null && notes !== (order.notes ?? '') && (
                    <Button size="sm" className="mt-2" loading={patch.isLoading} onClick={() => patch.mutate({ notes }, { onSuccess: () => { setNotes(null); toast.success(t('notes_saved')) } })}>{tc('save')}</Button>
                  )}
                </Card>
              </aside>
            </div>

            {/* Each dialog starts with the order as it is now. */}
            {statusTo && <StatusModal to={statusTo} canNotify={!data.hold} onClose={() => setStatusTo(null)} loading={patch.isLoading}
              onConfirm={(notify, tracking) => patch.mutate({ status: statusTo, notify, tracking }, { onSuccess: () => { toast.success(t('status_changed', { status: statusLabel(String(statusTo)) })); setStatusTo(null) } })} />}
            {payOpen && <PayModal open installmentId={payOpen.installmentId} order={order} installments={data.installments} onClose={() => setPayOpen(null)} onDone={() => { setPayOpen(null); refresh() }} />}
            {recordOpen && <RecordPaymentModal open order={order} onClose={() => setRecordOpen(false)} onDone={() => { setRecordOpen(false); refresh() }} />}
            {instOpen && <InstallmentsModal open orderId={id} onClose={() => setInstOpen(false)} onDone={() => { setInstOpen(false); refresh() }} />}
            {addrOpen && <AddressModal open order={order} onClose={() => setAddrOpen(false)} loading={patch.isLoading}
              onSave={(address, fee) => patch.mutate({ address, delivery_fee: fee }, { onSuccess: d => {
                setAddrOpen(false); toast.success(tc('saved'))
                if (d.events.filter(e => e.type === 'address').pop()?.details.rate_missing) toast(t('warn_fee_rate'), { duration: 8000 })
              } })} />}
          </div>
        )}
      </CommerceGate>
    </DashboardLayout>
  )
}

function StatusModal({ to, canNotify, onClose, onConfirm, loading }: { to: string | null; canNotify: boolean; onClose: () => void; onConfirm: (notify: boolean, tracking: string | null) => void; loading: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [notify, setNotify] = useState(true)
  const [tracking, setTracking] = useState('')
  return (
    <Modal open={!!to} onClose={onClose} size="sm" icon={ArrowPathIcon} title={to ? `${t('move_to')}: ${tc(`st_${to}` as 'st_new')}` : ''}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button variant={to === 'cancelled' || to === 'returned' ? 'danger' : 'primary'} loading={loading} onClick={() => onConfirm(notify, tracking.trim() || null)}>{tc('save')}</Button></>}>
      <div className="flex flex-col gap-4">
        {to === 'shipped' && <Field label={t('tracking')} hint={t('tracking_ph')}><Input dir="ltr" value={tracking} onChange={e => setTracking(e.target.value)} maxLength={200} /></Field>}
        {canNotify ? <Checkbox label={t('notify_customer')} checked={notify} onChange={e => setNotify(e.target.checked)} /> : <p className="text-sm text-muted">{t('hold_no_message')}</p>}
      </div>
    </Modal>
  )
}

function PayModal({ open, onClose, onDone, order, installments, installmentId }: { open: boolean; onClose: () => void; onDone: () => void; order: OrderRow; installments: Installment[]; installmentId?: string }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const { data, isLoading } = useQuery<{ methods: Methods }>('commerce-pay-methods', () => axios.get('/api/commerce/payment-accounts').then(r => r.data), { enabled: open })
  const [choice, setChoice] = useState('')
  const [amount, setAmount] = useState('')
  const [inst, setInst] = useState('')
  const [send, setSend] = useState(true)
  useEffect(() => { if (open) { setAmount(''); setInst('') } }, [open])
  const options = useMemo(() => {
    const m = data?.methods
    if (!m) return []
    return [
      ...m.providers.flatMap(p => p.methods.map(method => ({ value: `${p.provider}:${method}`, label: `${tc(`pay_${method}` as 'pay_card')} — ${labelOf(tc, 'prov', p.provider)}`, disabled: p.currencies.length > 0 && !p.currencies.includes(order.currency), verified: p.verified }))),
      ...m.manual.map(method => ({ value: `manual:${method}`, label: tc(`pay_${method}` as 'pay_card'), disabled: false, verified: true })),
    ]
  }, [data, order.currency, tc])
  const selected = choice || options.find(o => !o.disabled)?.value || ''
  const instId = installmentId || inst
  const instRow = installments.find(i => i.id === instId)
  const due = instRow ? Number(instRow.open_amount) : roundMoney(Math.max(0, Number(order.total) - Number(order.amount_paid)), order.currency)
  const mut = useMutation(() => {
    const [provider, method] = selected.split(':')
    return axios.post(`/api/commerce/orders/${order.id}/pay`, { provider, method, amount: amount === '' ? undefined : Number(amount), installment_id: instId || undefined, send }).then(r => r.data)
  }, {
    onSuccess: (d) => {
      if (d.sent && d.sent.ok === false) toast.error(d.sent.error === 'outside_window' ? tc('outside_window') : tc('error_generic'))
      else toast.success(d.sent ? t('pm_sent') : t('pm_created'))
      if (d.url && !send) navigator.clipboard?.writeText(d.url).catch(() => undefined)
      onDone()
    },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const sel = options.find(o => o.value === selected)
  return (
    <Modal open={open} onClose={onClose} icon={CreditCardIcon} title={t('pm_title')} description={t('pm_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button icon={PaperAirplaneIcon} loading={mut.isLoading} disabled={!selected} onClick={() => mut.mutate()}>{send ? t('pm_send') : t('pm_created')}</Button></>}>
      {isLoading ? <Skeleton lines={3} /> : options.length === 0 ? (
        <EmptyState size="sm" icon={CreditCardIcon} title={t('pm_none')} action={<Button size="sm" href="/dashboard/commerce/settings?tab=payments">{t('pm_setup')}</Button>} />
      ) : (
        <div className="flex flex-col gap-4">
          <Field label={t('pm_method')} hint={sel && !sel.verified ? tc('unverified_hint') : undefined}>
            <Select value={selected} onChange={e => setChoice(e.target.value)}>
              {options.map(o => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}{o.disabled ? ` (${t('pm_currency_no', { currency: order.currency })})` : ''}</option>)}
            </Select>
          </Field>
          {!installmentId && installments.some(i => Number(i.open_amount) > 0) && (
            <Field label={t('pm_installment')}>
              <Select value={inst} onChange={e => setInst(e.target.value)} options={[{ value: '', label: t('pm_installment_none') }, ...installments.filter(i => Number(i.open_amount) > 0).map(i => ({ value: i.id, label: `#${i.seq} · ${money(i.open_amount, i.currency)} · ${i.due_date}` }))]} />
            </Field>
          )}
          <Field label={t('pm_amount')} hint={t('pm_amount_hint')}>
            <Input type="number" min={0} step={moneyStep(order.currency)} value={amount} placeholder={String(due)} onChange={e => setAmount(e.target.value)} endAdornment={order.currency} />
          </Field>
          <Checkbox label={t('pm_send')} checked={send} onChange={e => setSend(e.target.checked)} />
        </div>
      )}
    </Modal>
  )
}

function RecordPaymentModal({ open, onClose, onDone, order }: { open: boolean; onClose: () => void; onDone: () => void; order: OrderRow }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('cash')
  const [key, setKey] = useState('')
  // One key per opening: pressing the button again after a lost answer records the money once.
  useEffect(() => { if (open) { setAmount(''); setKey(`${Date.now()}-${Math.random().toString(36).slice(2)}`) } }, [open])
  const due = roundMoney(Math.max(0, Number(order.total) - Number(order.amount_paid)), order.currency)
  const mut = useMutation(() => axios.post(`/api/commerce/orders/${order.id}/pay`, { received: true, method, amount: amount === '' ? due : Number(amount), key }), { onSuccess: () => { toast.success(t('payment_recorded')); onDone() }, onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) } })
  return (
    <Modal open={open} onClose={onClose} size="sm" icon={BanknotesIcon} title={t('rp_title')} description={t('rp_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={mut.isLoading} onClick={() => mut.mutate()}>{t('record_payment')}</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label={t('pm_amount')}><Input type="number" min={0} step={moneyStep(order.currency)} value={amount} placeholder={String(due)} onChange={e => setAmount(e.target.value)} endAdornment={order.currency} /></Field>
        <Field label={t('rp_method')}>
          <Select value={method} onChange={e => setMethod(e.target.value)} options={['cash', 'instapay', 'vodafone_cash', 'bank'].map(m => ({ value: m, label: tc(`pay_${m}` as 'pay_cash') }))} />
        </Field>
      </div>
    </Modal>
  )
}

function InstallmentsModal({ open, onClose, onDone, orderId }: { open: boolean; onClose: () => void; onDone: () => void; orderId: string }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [count, setCount] = useState('3')
  const [first, setFirst] = useState(() => new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10))
  const [every, setEvery] = useState('1')
  const [unit, setUnit] = useState('month')
  const mut = useMutation(() => axios.post(`/api/commerce/orders/${orderId}/installments`, { count: Number(count), first_due: first, every: Number(every), unit }), {
    onSuccess: () => { toast.success(t('inst_created')); onDone() }, onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  return (
    <Modal open={open} onClose={onClose} size="sm" icon={CalendarDaysIcon} title={t('inst_create')} description={t('inst_none')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={mut.isLoading} onClick={() => mut.mutate()}>{tc('create')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('inst_count')}><Input type="number" min={2} max={36} dir="ltr" value={count} onChange={e => setCount(e.target.value)} /></Field>
        <Field label={t('inst_first')}><Input type="date" dir="ltr" value={first} min={new Date().toISOString().slice(0, 10)} onChange={e => setFirst(e.target.value)} /></Field>
        <Field label={t('inst_every')}><Input type="number" min={1} max={12} dir="ltr" value={every} onChange={e => setEvery(e.target.value)} /></Field>
        <Field label={<span className="sr-only">{t('inst_every')}</span>}>
          <Select value={unit} onChange={e => setUnit(e.target.value)} options={['week', 'month'].map(u => ({ value: u, label: tc(`unit_${u}` as 'unit_month') }))} />
        </Field>
      </div>
    </Modal>
  )
}

function AddressModal({ open, onClose, onSave, order, loading }: { open: boolean; onClose: () => void; onSave: (a: Record<string, unknown>, fee: string) => void; order: OrderRow; loading: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [city, setCity] = useState(order.address?.city || '')
  const [text, setText] = useState(order.address?.text || '')
  const [lat, setLat] = useState(order.address?.lat != null ? String(order.address.lat) : '')
  const [lng, setLng] = useState(order.address?.lng != null ? String(order.address.lng) : '')
  const [fee, setFee] = useState('')
  return (
    <Modal open={open} onClose={onClose} icon={MapPinIcon} title={t('edit_address')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={loading} onClick={() => onSave({ city: city || null, text: text || null, lat: lat === '' ? null : Number(lat), lng: lng === '' ? null : Number(lng) }, fee)}>{tc('save')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('f_city')}><Input value={city} onChange={e => setCity(e.target.value)} /></Field>
        <Field label={t('f_fee')} hint={t('f_fee_auto')}><Input type="number" min={0} step={moneyStep(order.currency)} dir="ltr" value={fee} onChange={e => setFee(e.target.value)} placeholder={String(order.delivery_fee)} /></Field>
        <div className="sm:col-span-2"><Field label={t('f_address')}><Textarea rows={2} value={text} onChange={e => setText(e.target.value)} /></Field></div>
        <Field label={t('f_lat')}><Input dir="ltr" inputMode="decimal" value={lat} onChange={e => setLat(e.target.value)} /></Field>
        <Field label={t('f_lng')}><Input dir="ltr" inputMode="decimal" value={lng} onChange={e => setLng(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

