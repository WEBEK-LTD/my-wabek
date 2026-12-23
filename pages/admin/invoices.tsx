import React, { useEffect, useMemo, useState } from 'react'
import AdminLayout from '@/components/layout/AdminLayout'
import { useQuery } from 'react-query'
import axios from 'axios'
import {
  ArrowTopRightOnSquareIcon, BanknotesIcon, ChevronLeftIcon, ChevronRightIcon, DevicePhoneMobileIcon,
  DocumentArrowDownIcon, DocumentTextIcon, FunnelIcon, ReceiptPercentIcon, XMarkIcon,
} from '@heroicons/react/24/outline'
import {
  Avatar, Button, Card, DataTable, EmptyState, Input, PageHeader, SearchInput, Select, StatCard, StatusPill, Tooltip,
} from '@/components/ui'
import type { Column, Tone } from '@/components/ui'
import { useAdminT, usd } from '@/components/admin/i18n'
import { ErrorState, Notice } from '@/components/admin/shared'
import messages from '@/locales/admin/invoices'

const PAGE = 25
const APP_STORE_REPORTS = 'https://appstoreconnect.apple.com/itc/payments_and_financial_reports'

interface AdminInvoice {
  id: string
  number: string | null
  created: string | null
  status: string
  currency: string
  amount: number
  amount_paid: number
  amount_due: number
  customer_id: string | null
  customer_name: string | null
  customer_email: string | null
  user: { id: string; name: string | null; email: string } | null
  description: string | null
  billing_reason: string | null
  hosted_invoice_url: string | null
  invoice_pdf: string | null
}
type ListResponse =
  | { configured: false }
  | { configured: true; invoices: AdminInvoice[]; has_more: boolean; next_cursor: string | null; stripe_dashboard: string }
type SummaryResponse =
  | { configured: false }
  | { configured: true; summary: { paid_count: number; paid_totals: { currency: string; amount: number }[]; capped: boolean } }

type Range = 'last30' | 'last90' | 'thisYear' | 'all' | 'custom'

function useDebounced<T>(value: T, delay = 400) {
  const [v, setV] = useState(value)
  useEffect(() => { const id = setTimeout(() => setV(value), delay); return () => clearTimeout(id) }, [value, delay])
  return v
}

const day = (d: Date) => d.toISOString().slice(0, 10)
function rangeDates(range: Range, customFrom: string, customTo: string): { from?: string; to?: string } {
  const now = new Date()
  if (range === 'last30') return { from: day(new Date(now.getTime() - 29 * 86400_000)) }
  if (range === 'last90') return { from: day(new Date(now.getTime() - 89 * 86400_000)) }
  if (range === 'thisYear') return { from: `${now.getUTCFullYear()}-01-01` }
  if (range === 'custom') return { from: customFrom || undefined, to: customTo || undefined }
  return {}
}

/** Amount in its currency (Latin digits, like `usd`). */
function money(amount: number, currency: string) {
  const cur = (currency || 'usd').toUpperCase()
  if (cur === 'USD') return usd(amount)
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${cur}`
  }
}

const STATUS_TONE: Record<string, Tone> = { paid: 'success', open: 'warning', void: 'neutral', uncollectible: 'danger', draft: 'neutral' }

export default function AdminInvoicesPage() {
  const { t, fmtDate, fmtNumber } = useAdminT(messages)
  const [rawSearch, setRawSearch] = useState('')
  const search = useDebounced(rawSearch.trim())
  const [statusF, setStatusF] = useState('all')
  const [range, setRange] = useState<Range>('last30')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  // Cursor stack: cursors[i] = starting_after for page i (page 0 has none).
  const [cursors, setCursors] = useState<string[]>([])

  const { from, to } = rangeDates(range, customFrom, customTo)
  useEffect(() => { setCursors([]) }, [search, statusF, from, to])
  const cursor = cursors[cursors.length - 1]
  const filtering = statusF !== 'all' || range !== 'last30' || !!search

  const { data, isLoading, isError, refetch, isFetching } = useQuery<ListResponse>(
    ['admin-invoices', search, statusF, from, to, cursor],
    () => {
      const params = new URLSearchParams({ limit: String(PAGE) })
      if (search) params.set('q', search)
      if (statusF !== 'all') params.set('status', statusF)
      if (from) params.set('from', from)
      if (to) params.set('to', to)
      if (cursor) params.set('cursor', cursor)
      return axios.get(`/api/admin/invoices?${params.toString()}`).then(r => r.data)
    },
    { keepPreviousData: true },
  )
  const { data: summaryData, isLoading: summaryLoading } = useQuery<SummaryResponse>(
    ['admin-invoices-summary', from, to],
    () => {
      const params = new URLSearchParams({ summary: '1' })
      if (from) params.set('from', from)
      if (to) params.set('to', to)
      return axios.get(`/api/admin/invoices?${params.toString()}`).then(r => r.data)
    },
  )

  const configured = data ? data.configured : true
  const list = data && data.configured ? data : null
  const rows = useMemo(() => list?.invoices || [], [list])
  const summary = summaryData && summaryData.configured ? summaryData.summary : null
  const totals = summary?.paid_totals || []
  const rangeText = !from && !to ? t('allTime') : t('rangeLabel', { from: from ? fmtDate(from) : '…', to: fmtDate(to || new Date()) })

  const statusLabel: Record<string, string> = {
    paid: t('statusPaid'), open: t('statusOpen'), void: t('statusVoid'), uncollectible: t('statusUncollectible'), draft: t('statusDraft'),
  }

  const columns: Column<AdminInvoice>[] = [
    {
      key: 'number', header: t('number'),
      cell: i => <span dir="ltr" className="whitespace-nowrap font-mono text-xs text-ink">{i.number || t('noNumber')}</span>,
    },
    { key: 'date', header: t('date'), cell: i => <span className="tabular whitespace-nowrap text-xs text-muted">{fmtDate(i.created)}</span> },
    {
      key: 'customer', header: t('customer'),
      cell: i => {
        const name = i.user?.name || i.customer_name
        const email = i.user?.email || i.customer_email
        return (
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={name || email || '?'} size="sm" />
            <div className="min-w-0">
              <p className="max-w-[180px] truncate font-medium text-ink" dir="auto">{name || '—'}</p>
              <p dir="ltr" className="max-w-[180px] truncate text-start text-xs text-muted">{email || i.customer_id || '—'}</p>
            </div>
          </div>
        )
      },
    },
    {
      key: 'description', header: t('description'), hideBelow: 'lg',
      cell: i => <span className="line-clamp-2 block min-w-[160px] max-w-[240px] text-xs text-body" dir="auto">{i.description || '—'}</span>,
    },
    {
      key: 'amount', header: t('amount'), align: 'end',
      cell: i => <span dir="ltr" className="tabular whitespace-nowrap text-sm font-medium text-ink">{money(i.amount, i.currency)}</span>,
    },
    {
      key: 'status', header: t('status'),
      cell: i => <StatusPill status={i.status} tone={STATUS_TONE[i.status] || 'neutral'} pulse={false}>{statusLabel[i.status] || i.status}</StatusPill>,
    },
    {
      key: 'links', header: <span className="sr-only">{t('links')}</span>, align: 'end',
      cell: i => (
        <div className="flex items-center justify-end gap-1">
          {i.hosted_invoice_url && (
            <Tooltip content={t('view')}>
              <Button size="icon-sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={i.hosted_invoice_url} external
                aria-label={t('viewInvoice', { number: i.number || i.id })} />
            </Tooltip>
          )}
          {i.invoice_pdf && (
            <Tooltip content={t('pdf')}>
              <Button size="icon-sm" variant="ghost" icon={DocumentArrowDownIcon} href={i.invoice_pdf} external
                aria-label={t('downloadPdf', { number: i.number || i.id })} />
            </Tooltip>
          )}
        </div>
      ),
    },
  ]

  const clearFilters = () => { setStatusF('all'); setRange('last30'); setCustomFrom(''); setCustomTo(''); setRawSearch('') }

  const appleNotice = (
    <Notice tone="info" icon={DevicePhoneMobileIcon} title={t('appleTitle')} className="mb-6">
      {t('appleBody')}{' '}
      <a href={APP_STORE_REPORTS} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
        {t('appleLink')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" aria-hidden="true" />
      </a>{' · '}
      <a href="https://play.google.com/console/developers" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
        {t('playLink')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </Notice>
  )

  return (
    <AdminLayout title={t('invoices')}>
      <PageHeader className="mb-6"
        eyebrow={t('administration')}
        title={t('invoices')}
        description={t('pageDescription')}
        actions={list ? <Button size="sm" variant="secondary" icon={ArrowTopRightOnSquareIcon} href={`${list.stripe_dashboard}/invoices`} external>{t('openStripe')}</Button> : undefined}
      />

      {appleNotice}

      {!configured ? (
        <Card>
          <EmptyState icon={BanknotesIcon} title={t('notConfiguredTitle')} description={t('notConfiguredBody')} />
        </Card>
      ) : (
        <>
          <div className="mb-6 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
            <StatCard loading={summaryLoading} icon={BanknotesIcon} label={t('paidInRange')}
              value={<span dir="ltr">{totals.length ? money(totals[0].amount, totals[0].currency) : usd(0)}</span>}
              sub={<>
                {rangeText}
                {totals.length > 1 && <> · <span dir="ltr" className="font-medium text-link">{totals.slice(1).map(x => money(x.amount, x.currency)).join(' · ')}</span></>}
              </>} />
            <StatCard loading={summaryLoading} icon={ReceiptPercentIcon} label={t('paidInvoices')}
              value={fmtNumber(summary?.paid_count ?? 0)}
              sub={summary?.capped ? t('firstInvoicesOnly', { n: fmtNumber(summary.paid_count) }) : rangeText}
              subTone={summary?.capped ? 'warning' : 'muted'} />
          </div>

          <Card padding="none">
            <div className="flex flex-col gap-3 border-b border-line-soft p-4 xl:flex-row xl:items-center">
              <SearchInput value={rawSearch} onChange={setRawSearch} placeholder={t('searchPlaceholder')} size="sm" wrapperClassName="xl:max-w-sm xl:flex-1" />
              <div className="flex flex-wrap items-center gap-2">
                <FunnelIcon className="hidden h-4 w-4 text-muted sm:block" aria-hidden="true" />
                <Select size="sm" aria-label={t('filterStatus')} value={statusF} onChange={e => setStatusF(e.target.value)} className="min-w-[140px]"
                  options={[
                    { value: 'all', label: t('allStatuses') },
                    { value: 'paid', label: t('statusPaid') },
                    { value: 'open', label: t('statusOpen') },
                    { value: 'void', label: t('statusVoid') },
                    { value: 'uncollectible', label: t('statusUncollectible') },
                    { value: 'draft', label: t('statusDraft') },
                  ]} />
                <Select size="sm" aria-label={t('filterRange')} value={range} onChange={e => setRange(e.target.value as Range)} className="min-w-[150px]"
                  options={[
                    { value: 'last30', label: t('last30') },
                    { value: 'last90', label: t('last90') },
                    { value: 'thisYear', label: t('thisYear') },
                    { value: 'all', label: t('allTime') },
                    { value: 'custom', label: t('customRange') },
                  ]} />
                {range === 'custom' && (
                  <>
                    <Input size="sm" type="date" dir="ltr" aria-label={t('fromDate')} value={customFrom} max={customTo || undefined}
                      onChange={e => setCustomFrom(e.target.value)} className="w-[160px]" />
                    <Input size="sm" type="date" dir="ltr" aria-label={t('toDate')} value={customTo} min={customFrom || undefined}
                      onChange={e => setCustomTo(e.target.value)} className="w-[160px]" />
                  </>
                )}
                {filtering && <Button size="sm" variant="ghost" icon={XMarkIcon} onClick={clearFilters}>{t('clear')}</Button>}
              </div>
            </div>

            {isError ? <div className="p-4"><ErrorState onRetry={() => refetch()} /></div> : (
              <div className={isFetching && !isLoading ? 'opacity-70 transition-opacity' : 'transition-opacity'}>
                {!!search && list?.has_more && (
                  <Notice tone="warning" className="m-4 mb-0">{t('searchCapped')}</Notice>
                )}
                <DataTable
                  rows={rows}
                  loading={isLoading}
                  skeletonRows={8}
                  rowKey={i => i.id}
                  columns={columns}
                  minWidth={760}
                  dense
                  caption={t('invoicesList')}
                  empty={<EmptyState size="sm" icon={DocumentTextIcon}
                    title={filtering ? t('noMatchingInvoices') : t('noInvoicesYet')}
                    description={filtering ? t('tryAnotherSearchClear') : t('noInvoicesHint')}
                    action={filtering ? <Button size="sm" variant="secondary" onClick={clearFilters}>{t('clearFilters')}</Button> : undefined} />}
                />
              </div>
            )}
            {(cursors.length > 0 || !!list?.next_cursor) && (
              <nav aria-label={t('pagination')} className="flex items-center justify-between gap-3 border-t border-line-soft px-4 py-3">
                <Button size="sm" variant="secondary" icon={ChevronRightIcon} className="[&_svg]:ltr:rotate-180" disabled={!cursors.length || isFetching}
                  onClick={() => setCursors(c => c.slice(0, -1))}>
                  {t('previous')}
                </Button>
                <span className="tabular text-sm text-muted">{t('pageN', { page: fmtNumber(cursors.length + 1) })}</span>
                <Button size="sm" variant="secondary" iconEnd={ChevronLeftIcon} className="[&_svg]:ltr:rotate-180" disabled={!list?.next_cursor || isFetching}
                  onClick={() => { const next = list?.next_cursor; if (next) setCursors(c => [...c, next]) }}>
                  {t('next')}
                </Button>
              </nav>
            )}
          </Card>
        </>
      )}
    </AdminLayout>
  )
}
