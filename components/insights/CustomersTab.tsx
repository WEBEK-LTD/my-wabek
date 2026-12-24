// Insights › At risk / Customer value / a segment's customers: one paged
// table of customers with their insight row. At risk adds selection,
// one-click win-back and "mark at risk".
import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowUturnLeftIcon, ExclamationTriangleIcon, ShieldCheckIcon, UsersIcon } from '@heroicons/react/24/outline'
import { Button, Card, Checkbox, DataTable, EmptyState, ProgressBar, SearchInput, Select, Tooltip, type Column } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { StageBadge } from '@/components/crm/shared'
import type { ChurnDriver } from '@/lib/insights/core'
import { Notice } from '@/components/settings/Shared'
import { sendErrorText } from '@/lib/send-error-text'
import { DriverChips, RiskBadge, RiskMeter, SegmentBadge, contactLabel, insErrorText, useInsT, useMoney } from './shared'
import { phoneText } from '@/lib/channels/phone-display'

export interface CustomerRow {
  contact_id: string
  orders_count: number
  revenue: number
  avg_order_value: number
  last_order_at: string | null
  recency_days: number | null
  r_score: number | null; f_score: number | null; m_score: number | null
  rfm_segment: string | null
  clv_historical: number
  clv_predicted: number
  churn_risk: number
  churn_level: 'low' | 'medium' | 'high'
  churn_drivers: ChurnDriver[]
  contact: { id: string; name: string | null; phone: string | null; lifecycle_stage: string | null; opted_out?: boolean }
}

type Mode = 'at_risk' | 'value' | 'segment'

interface WinBackAnswer { results: Array<{ contact_id: string; status: string; code?: string }>; sent: number; left: string[]; stopped: string | null }
const WINBACK_GROUP = 20
const MARK_GROUP = 200

export function CustomersTab({ mode, segment, currency, canEdit, churn }: { mode: Mode; segment?: string; currency: string | null; canEdit: boolean; churn: boolean }) {
  const { t, fmtNumber, lang } = useInsT()
  const money = useMoney(currency)
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [level, setLevel] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  useEffect(() => { const x = setTimeout(() => setDebounced(search.trim()), 300); return () => clearTimeout(x) }, [search])
  useEffect(() => { setPage(1); setSelected(new Set()) }, [debounced, level, mode, segment])

  const params = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), limit: '25' })
    if (mode === 'at_risk') p.set('view', 'at_risk')
    if (mode === 'value') p.set('sort', 'clv')
    if (mode === 'segment' && segment) { p.set('segment', segment); p.set('sort', 'clv') }
    if (debounced) p.set('search', debounced)
    if (level) p.set('level', level)
    return p.toString()
  }, [page, mode, segment, debounced, level])

  const q = useQuery<{ customers: CustomerRow[]; total: number; limit: number }>(['insights-customers', params],
    () => axios.get(`/api/crm/insights/customers?${params}`).then(r => r.data), { keepPreviousData: true, retry: false })
  const rows = q.data?.customers || []
  const pages = Math.max(1, Math.ceil((q.data?.total || 0) / 25))

  // In small groups: each answer moves the progress on, and what is not sent yet stays selected.
  const [progress, setProgress] = useState<{ done: number; all: number } | null>(null)
  const [report, setReport] = useState<{ sent: number; reasons: Array<{ code: string; n: number }>; stopped: string | null } | null>(null)
  const winback = useMutation(async (ids: string[]) => {
    const reasons = new Map<string, number>()
    let todo = ids, sent = 0, stopped: string | null = null
    setReport(null)
    try {
      while (todo.length && !stopped) {
        setProgress({ done: ids.length - todo.length, all: ids.length })
        const group = todo.slice(0, WINBACK_GROUP)
        const d = await axios.post('/api/crm/insights/winback', { contact_ids: group }).then(r => r.data as WinBackAnswer)
        const left = new Set(d.left)
        const handled = group.filter(id => !left.has(id))
        if (!handled.length && !d.stopped) break
        sent += d.sent
        stopped = d.stopped
        for (const r of d.results) if (r.status !== 'sent') reasons.set(r.code || 'send_failed', (reasons.get(r.code || 'send_failed') || 0) + 1)
        const failed = new Set(d.results.filter(r => r.status === 'failed').map(r => r.contact_id))
        setSelected(s => { const n = new Set(s); handled.forEach(id => { if (!failed.has(id)) n.delete(id) }); return n })
        todo = todo.filter(id => !handled.includes(id))
      }
    } finally {
      setProgress(null)
      if (sent || stopped || reasons.size) setReport({ sent, stopped, reasons: Array.from(reasons, ([code, n]) => ({ code, n })) })
    }
    return sent
  }, {
    onSuccess: n => { if (n) toast.success(t('winback_sent', { n: fmtNumber(n) })) },
    onError: (e: unknown) => { toast.error(insErrorText(e, t)) },
  })
  const mark = useMutation(async (ids: string[]) => {
    let changed = 0
    for (let i = 0; i < ids.length; i += MARK_GROUP) {
      changed += (await axios.post('/api/crm/insights/at-risk', { contact_ids: ids.slice(i, i + MARK_GROUP) })).data.changed
      setSelected(s => new Set(Array.from(s).filter(id => !ids.slice(0, i + MARK_GROUP).includes(id))))
    }
    return changed
  }, {
    onSuccess: n => { toast.success(t('marked', { n: fmtNumber(n) })) },
    onError: (e: unknown) => { toast.error(insErrorText(e, t)) },
    onSettled: () => { qc.invalidateQueries('insights-customers') },
  })
  const reason = (code: string) => (code === 'already_sent' ? t('winback_already') : sendErrorText(code, lang))
  const busy = winback.isLoading || mark.isLoading
  const pageIds = rows.map(r => r.contact_id)
  const allOnPage = pageIds.length > 0 && pageIds.every(id => selected.has(id))
  const toggle = (id: string) => setSelected(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const selectable = mode === 'at_risk' && canEdit

  const customerCell = (r: CustomerRow) => (
    <div className="min-w-0">
      <Link href={`/dashboard/crm/contacts/${r.contact_id}`} className="block truncate font-medium text-ink hover:text-link" dir="auto">{contactLabel(r.contact)}</Link>
      <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
        {r.contact?.name && r.contact.phone && <span className="text-xs tabular text-muted" dir="ltr">{phoneText(r.contact.phone)}</span>}
        <span className="sm:hidden"><StageBadge stage={r.contact?.lifecycle_stage} size="sm" /></span>
      </span>
    </div>
  )

  const columns: Column<CustomerRow>[] = mode === 'at_risk' ? [
    ...(selectable ? [{
      key: 'sel', className: 'w-10', headerClassName: 'w-10',
      header: <Checkbox aria-label={t('select_all')} checked={allOnPage} onChange={() => setSelected(allOnPage ? new Set() : new Set(pageIds))} />,
      cell: (r: CustomerRow) => <Checkbox aria-label={t('select_row', { name: contactLabel(r.contact) })} checked={selected.has(r.contact_id)} onChange={() => toggle(r.contact_id)} />,
    }] : []),
    { key: 'customer', header: t('col_customer'), cell: customerCell },
    { key: 'risk', header: t('col_risk'), className: 'w-24 sm:w-36', cell: r => <div className="space-y-1.5"><RiskBadge score={r.churn_risk} /><RiskMeter score={r.churn_risk} /></div> },
    { key: 'drivers', header: t('col_drivers'), hideBelow: 'md', cell: r => <DriverChips drivers={r.churn_drivers} /> },
    { key: 'last', header: t('col_last_order'), hideBelow: 'lg', cell: r => <span className="whitespace-nowrap text-sm tabular text-body">{r.recency_days === null ? '—' : t('days_ago', { n: fmtNumber(r.recency_days) })}</span> },
    { key: 'value', header: t('col_value'), align: 'end', hideBelow: 'sm', cell: r => <span className="tabular text-sm font-medium text-ink">{money(r.clv_predicted)}</span> },
    ...(canEdit ? [{
      key: 'actions', header: <span className="sr-only">{t('col_actions')}</span>, align: 'end' as const,
      cell: (r: CustomerRow) => (
        <div className="flex justify-end gap-1.5">
          <Tooltip content={t('winback_hint')}>
            <Button size="sm" variant="secondary" icon={ArrowUturnLeftIcon} className="hidden sm:inline-flex" disabled={busy || r.contact?.opted_out} onClick={() => winback.mutate([r.contact_id])}>{t('winback')}</Button>
          </Tooltip>
          <Button size="icon-sm" variant="secondary" icon={ArrowUturnLeftIcon} className="sm:hidden" aria-label={t('winback')} disabled={busy || r.contact?.opted_out} onClick={() => winback.mutate([r.contact_id])} />
          {r.contact?.lifecycle_stage !== 'at_risk' && (
            <Button size="icon-sm" variant="ghost" icon={ShieldCheckIcon} className="hidden sm:inline-flex" aria-label={t('mark_at_risk')} disabled={busy} onClick={() => mark.mutate([r.contact_id])} />
          )}
        </div>
      ),
    }] : []),
  ] : [
    { key: 'customer', header: t('col_customer'), cell: customerCell },
    { key: 'segment', header: t('col_segment'), hideBelow: 'sm', cell: r => <SegmentBadge segment={r.rfm_segment} /> },
    { key: 'orders', header: t('col_orders'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular text-sm">{fmtNumber(r.orders_count)}</span> },
    { key: 'revenue', header: t('col_revenue'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular text-sm">{money(r.revenue)}</span> },
    { key: 'aov', header: t('col_aov'), align: 'end', hideBelow: 'lg', cell: r => <span className="tabular text-sm text-body">{money(r.avg_order_value)}</span> },
    { key: 'rfm', header: t('col_rfm'), align: 'center', hideBelow: 'lg', cell: r => <span className="tabular text-xs text-muted" dir="ltr">{r.r_score ?? '–'} · {r.f_score ?? '–'} · {r.m_score ?? '–'}</span> },
    ...(churn ? [{ key: 'risk', header: t('col_risk'), hideBelow: 'md' as const, cell: (r: CustomerRow) => <RiskBadge score={r.churn_risk} /> }] : []),
    { key: 'clv', header: t('col_value'), align: 'end', cell: r => <span className="tabular text-sm font-semibold text-ink">{money(r.clv_predicted)}</span> },
  ]

  const empty = mode === 'at_risk'
    ? <EmptyState icon={ShieldCheckIcon} title={t('at_risk_empty_title')} description={t('at_risk_empty_desc')} />
    : <EmptyState icon={UsersIcon} title={t('value_empty_title')} description={t('value_empty_desc')} />

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="sm:w-72"><SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} aria-label={t('search_ph')} /></div>
        {mode === 'at_risk' && (
          <div className="sm:w-48">
            <Select size="sm" aria-label={t('filter_level')} value={level} onChange={e => setLevel(e.target.value)}
              options={[{ value: '', label: t('filter_all_levels') }, { value: 'high', label: t('level_high') }, { value: 'medium', label: t('level_medium') }]} />
          </div>
        )}
        <span className="flex-1" />
        {selectable && selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label={t('selected', { n: selected.size })}>
            <span className="text-sm font-medium text-ink">{t('selected', { n: fmtNumber(selected.size) })}</span>
            <Button size="sm" icon={ArrowUturnLeftIcon} loading={winback.isLoading} disabled={busy} onClick={() => winback.mutate(Array.from(selected))}>{t('winback_selected', { n: fmtNumber(selected.size) })}</Button>
            <Button size="sm" variant="secondary" icon={ExclamationTriangleIcon} loading={mark.isLoading} disabled={busy} onClick={() => mark.mutate(Array.from(selected))}>{t('mark_at_risk_selected', { n: fmtNumber(selected.size) })}</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>{t('clear_selection')}</Button>
          </div>
        )}
      </div>
      {progress && progress.all > 1 && (
        <div role="status" className="space-y-1.5">
          <p className="text-sm text-body">{t('winback_progress', { n: fmtNumber(progress.done), total: fmtNumber(progress.all) })}</p>
          <ProgressBar value={(progress.done / progress.all) * 100} />
        </div>
      )}
      {report && (report.stopped || report.reasons.length > 0) && (
        <Notice tone="warning" icon={ExclamationTriangleIcon} title={t('winback_report', { n: fmtNumber(report.sent) })}
          action={<Button size="sm" variant="ghost" onClick={() => setReport(null)}>{t('winback_report_close')}</Button>}>
          <ul className="space-y-1">
            {report.stopped && <li>{t('winback_stopped', { reason: reason(report.stopped) })}</li>}
            {report.reasons.map(r => <li key={r.code}>{t('winback_reason', { n: fmtNumber(r.n), reason: reason(r.code) })}</li>)}
          </ul>
        </Notice>
      )}
      {q.isError ? (
        <Card><LoadError title={t('load_failed')} description={insErrorText(q.error, t)} onRetry={() => q.refetch()} /></Card>
      ) : (
        <Card padding="none">
          <DataTable columns={columns} rows={q.isLoading ? undefined : rows} loading={q.isLoading} rowKey={r => r.contact_id} empty={empty} minWidth={0} skeletonRows={6} />
          {pages > 1 && (
            <div className="flex items-center justify-between gap-3 border-t border-line-soft px-4 py-3">
              <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{t('prev')}</Button>
              <span className="text-xs tabular text-muted">{t('page_of', { page: fmtNumber(page), pages: fmtNumber(pages) })}</span>
              <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>{t('next')}</Button>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
