import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BanknotesIcon, CheckBadgeIcon, ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Skeleton, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/delivery/manage'
import common from '@/locales/dashboard/delivery/common'
import boardMsgs from '@/locales/dashboard/delivery/board'
import { DeliveryGate, DeliveryTabs, StatusBadge, shiftDay, todayIn, useDeliveryError, useMoney, type Courier, type JobStatus, type SettingsResponse } from '@/components/delivery/shared'

interface Cash { currency: string; due: number; collected: number; short: number; to_settle: number; to_settle_jobs: number; oldest_unsettled: string | null }
interface Row {
  courier: Courier
  summary: { jobs: number; delivered: number; failed: number; due: number; collected: number; short: number; unsettled: number; currency: string | null }
  cash: Cash[]
  jobs: { id: string; status: JobStatus; order_ref: string | null; customer_name: string | null; cod_amount: number; cash_collected: number | null; settled: boolean; failure_reason: string | null; currency: string }[]
}
interface Data { date: string; couriers: Row[]; settlements: { id: string; courier_id: string; expected: number; received: number; difference: number; jobs_count: number; currency: string; note: string | null; created_at: string }[]; can_settle: boolean }

function Amount({ label, value, tone }: { label: string; value: string; tone?: 'danger' | 'success' }) {
  return (
    <div className="rounded-xl bg-surface-2 px-3 py-2.5">
      <p className="text-xs text-muted">{label}</p>
      <p className={cn('tabular font-semibold', tone === 'danger' ? 'text-danger' : tone === 'success' ? 'text-success' : 'text-ink')}>{value}</p>
    </div>
  )
}

function CashView({ s }: { s: SettingsResponse }) {
  const { t, fmtNumber, fmtDate, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tb } = useT(boardMsgs)
  const money = useMoney()
  const errText = useDeliveryError()
  const qc = useQueryClient()
  const today = todayIn(s.settings.timezone)
  const [date, setDate] = useState(today)
  const [settling, setSettling] = useState<{ row: Row; cash: Cash } | null>(null)
  const [received, setReceived] = useState('')
  const [note, setNote] = useState('')
  const q = useQuery<Data>(['delivery-cash', date], () => axios.get('/api/delivery/reconcile', { params: { date } }).then(r => r.data), { keepPreviousData: true })
  const settle = useMutation(() => axios.post('/api/delivery/reconcile', { courier_id: settling!.row.courier.id, date, currency: settling!.cash.currency, received: Number(received), note }), {
    onSuccess: () => { toast.success(t('k_settled')); setSettling(null); qc.invalidateQueries('delivery-cash'); qc.invalidateQueries('delivery-board') },
    onError: (e) => { toast.error(errText(e)) },
  })
  const rows = (q.data?.couriers || []).filter(r => r.summary.jobs > 0 || r.cash.some(c => c.to_settle > 0))
  const open = (row: Row, cash: Cash) => { setSettling({ row, cash }); setReceived(String(cash.to_settle)); setNote('') }
  const diff = settling ? Math.round((Number(received || 0) - settling.cash.to_settle) * 1000) / 1000 : 0

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('k_title')} description={t('k_desc')}
        actions={
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="icon" aria-label={tb('prev_day')} onClick={() => setDate(d => shiftDay(d, -1))}><ChevronRightIcon className="h-4 w-4 ltr:hidden" /><ChevronLeftIcon className="h-4 w-4 rtl:hidden" /></Button>
            <Input type="date" dir="ltr" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="w-[150px]" aria-label={tb('pick_date')} />
            <Button variant="secondary" size="icon" aria-label={tb('next_day')} disabled={date >= today} onClick={() => setDate(d => shiftDay(d, 1))}><ChevronLeftIcon className="h-4 w-4 ltr:hidden" /><ChevronRightIcon className="h-4 w-4 rtl:hidden" /></Button>
          </div>
        } />
      <DeliveryTabs />
      {q.isLoading ? <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map(i => <Card key={i}><Skeleton lines={6} /></Card>)}</div>
        : q.isError || !q.data ? <Card><LoadError onRetry={() => q.refetch()} /></Card>
        : rows.length === 0 ? <EmptyState variant="card" icon={BanknotesIcon} title={t('k_empty')} description={t('k_empty_desc')} />
        : (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {rows.map(r => {
              const days: Cash[] = r.cash.length ? r.cash : [{ currency: r.summary.currency || 'USD', due: 0, collected: 0, short: 0, to_settle: 0, to_settle_jobs: 0, oldest_unsettled: null }]
              const waiting = days.some(c => c.to_settle > 0)
              return (
                <Card key={r.courier.id} padding="none">
                  <div className="flex items-center gap-3 border-b border-line-soft px-4 py-3">
                    <Avatar name={r.courier.name} size="sm" />
                    <p className="min-w-0 flex-1 truncate font-semibold text-ink" dir="auto">{r.courier.name}</p>
                    {!waiting && r.summary.collected > 0 && <Badge tone="success" icon={CheckBadgeIcon}>{t('k_all_settled')}</Badge>}
                  </div>
                  {days.map(c => (
                    <div key={c.currency} className="flex flex-col gap-2 border-b border-line-soft p-4 last:border-b-0">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <Amount label={t('k_due')} value={money(c.due, c.currency)} />
                        <Amount label={t('k_collected')} value={money(c.collected, c.currency)} />
                        <Amount label={t('k_short')} value={money(c.short, c.currency)} tone={c.short > 0 ? 'danger' : undefined} />
                        <Amount label={t('k_to_settle')} value={money(c.to_settle, c.currency)} tone={c.to_settle > 0 ? undefined : 'success'} />
                      </div>
                      {c.to_settle > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs text-warning">{c.oldest_unsettled && c.oldest_unsettled < date ? t('k_to_settle_since', { date: fmtDate(c.oldest_unsettled) }) : ''}</p>
                          {q.data!.can_settle && <Button size="sm" icon={BanknotesIcon} onClick={() => open(r, c)}>{t('k_settle')}</Button>}
                        </div>
                      )}
                    </div>
                  ))}
                  {r.jobs.length > 0 && (
                    <ul className="divide-y divide-line-soft">
                      {r.jobs.map(j => (
                        <li key={j.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-ink" dir="auto">{j.customer_name || tc('unknown_customer')} <span className="tabular text-xs text-muted" dir="ltr">{tc('order_ref', { ref: j.order_ref || '' })}</span></span>
                            <StatusBadge status={j.status} />
                          </span>
                          <span className="text-end">
                            <span className="tabular block font-medium text-ink">{j.cash_collected === null ? (j.status === 'delivered' && j.cod_amount > 0 ? <span className="text-warning">{t('k_not_collected')}</span> : '—') : money(j.cash_collected, j.currency)}</span>
                            {j.cod_amount > 0 && <span className="tabular block text-xs text-muted">{t('k_due')}: {money(j.cod_amount, j.currency)}</span>}
                          </span>
                          {j.settled && <CheckBadgeIcon className="h-5 w-5 shrink-0 text-success" aria-label={t('k_settled_badge')} />}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              )
            })}
          </div>
        )}
      {!!q.data?.settlements.length && (
        <Card padding="none">
          <h2 className="border-b border-line-soft px-4 py-3 text-[15px] font-semibold text-ink">{t('k_settlements')}</h2>
          <ul className="divide-y divide-line-soft">
            {q.data.settlements.map(st => {
              const c = q.data!.couriers.find(r => r.courier.id === st.courier_id)?.courier
              return (
                <li key={st.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <span className="min-w-0 flex-1"><span className="font-medium text-ink" dir="auto">{c?.name || ''}</span><span className="block text-xs text-muted">{t('k_by', { time: fmtDateTime(st.created_at) })}{st.note ? ` · ${st.note}` : ''}</span></span>
                  <span className="tabular text-end"><span className="block font-semibold text-ink">{money(st.received, st.currency)}</span>
                    <span className={cn('block text-xs', st.difference < 0 ? 'text-danger' : st.difference > 0 ? 'text-success' : 'text-muted')}>{t('k_diff', { amount: money(st.difference, st.currency) })}</span></span>
                </li>
              )
            })}
          </ul>
        </Card>
      )}
      <Modal open={!!settling} onClose={() => setSettling(null)} icon={BanknotesIcon} title={settling ? t('k_settle_title', { name: settling.row.courier.name, currency: settling.cash.currency }) : ''}
        description={settling ? t('k_expected', { amount: money(settling.cash.to_settle, settling.cash.currency), n: fmtNumber(settling.cash.to_settle_jobs) }) : undefined}
        footer={<><Button variant="ghost" onClick={() => setSettling(null)}>{tc('cancel')}</Button><Button loading={settle.isLoading} disabled={received === ''} onClick={() => settle.mutate()}>{t('k_settle')}</Button></>}>
        <div className="flex flex-col gap-4">
          <Field label={t('k_received')}><Input type="number" inputMode="decimal" dir="ltr" min={0} step="0.01" value={received} onChange={e => setReceived(e.target.value)} autoFocus /></Field>
          {settling && received !== '' && diff !== 0 && <p className={cn('text-sm font-medium', diff < 0 ? 'text-danger' : 'text-success')}>{t('k_diff', { amount: money(diff, settling.cash.currency) })}</p>}
          <Field label={t('k_note')}><Textarea rows={2} maxLength={500} value={note} onChange={e => setNote(e.target.value)} /></Field>
        </div>
      </Modal>
    </div>
  )
}

export default function DeliveryCashPage() {
  return <DashboardLayout><DeliveryGate>{s => <CashView s={s} />}</DeliveryGate></DashboardLayout>
}
