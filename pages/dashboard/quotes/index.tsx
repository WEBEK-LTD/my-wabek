import { useMemo, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { useRouter } from 'next/router'
import {
  CheckBadgeIcon, ClockIcon, DocumentTextIcon, EyeIcon, PlusIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, DataTable, EmptyState, PageHeader, SearchInput, StatCard, Tabs } from '@/components/ui'
import { STATUS_TONE, type QuoteListRow } from '@/components/growth/quote-types'
import { GrowthLoadState, useMoney } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/growth/quotes'
import common from '@/locales/dashboard/growth/common'

interface Stats { total: number; sent: number; viewed: number; accepted: number; declined: number; accepted_value: number; open_value: number; currency: string | null; used_this_month: number; limit_month: number }

export default function QuotesPage() {
  const { t, fmtNumber, fmtDate, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const router = useRouter()
  const canEdit = usePermissions().can('growth', 'edit')
  const [status, setStatus] = useState('all')
  const [search, setSearch] = useState('')
  const { data, isLoading, error, refetch } = useQuery<{ quotes: QuoteListRow[]; stats: Stats }>('growth-quotes', () => axios.get('/api/growth/quotes').then(r => r.data))
  const quotes = data?.quotes || []
  const stats = data?.stats

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return quotes.filter(x => (status === 'all' || x.status === status) && (!q || [x.number, x.customer_name, x.customer_phone, x.title, x.customer_company].some(v => String(v || '').toLowerCase().includes(q))))
  }, [quotes, status, search])

  const counts = useMemo(() => quotes.reduce<Record<string, number>>((m, x) => { m[x.status] = (m[x.status] || 0) + 1; return m }, {}), [quotes])
  const atLimit = !!stats && stats.limit_month >= 0 && stats.limit_month !== 0 && stats.used_this_month >= stats.limit_month
  const rate = stats && stats.sent ? Math.round((stats.accepted / stats.sent) * 100) : 0
  const cur = stats?.currency || undefined

  const newButton = canEdit ? <Button icon={PlusIcon} href="/dashboard/quotes/new" disabled={atLimit}>{t('new_quote')}</Button> : undefined

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} actions={error ? undefined : newButton} />
        {error ? <GrowthLoadState error={error} feature="allow_quotes" onRetry={() => refetch()} /> : (
          <>
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard loading={isLoading} icon={ClockIcon} label={t('stat_open')} value={money(stats?.open_value || 0, cur)} sub={t('stat_open_sub', { n: fmtNumber((counts.sent || 0) + (counts.viewed || 0)) })} />
              <StatCard loading={isLoading} icon={CheckBadgeIcon} label={t('stat_accepted')} value={money(stats?.accepted_value || 0, cur)} sub={t('stat_accepted_sub', { n: fmtNumber(stats?.accepted || 0) })} subTone="success" />
              <StatCard loading={isLoading} icon={DocumentTextIcon} label={t('stat_rate')} value={`${fmtNumber(rate)}%`} sub={t('stat_rate_sub')} progress={rate} progressMax={100} />
              <StatCard loading={isLoading} icon={EyeIcon} label={t('stat_viewed')} value={fmtNumber(stats?.viewed || 0)} sub={t('stat_viewed_sub', { n: fmtNumber(stats?.sent || 0) })} />
            </div>

            <Card padding="none">
              <div className="flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
                <div className="-mx-1 overflow-x-auto scrollbar-none">
                  <Tabs variant="pills" size="sm" value={status} onChange={setStatus}
                    tabs={(['all', 'draft', 'sent', 'viewed', 'accepted', 'declined', 'expired'] as const).map(s => ({
                      id: s, label: s === 'all' ? t('f_all') : t(`s_${s}`), count: s === 'all' ? quotes.length : counts[s] || 0,
                    }))} />
                </div>
                <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} size="sm" wrapperClassName="w-full lg:w-72" aria-label={tc('search')} />
              </div>
              {stats && (
                <p className="border-t border-line-soft px-5 py-2 text-xs text-muted sm:px-6">
                  {stats.limit_month < 0 ? t('usage_unlimited', { used: fmtNumber(stats.used_this_month) }) : t('usage', { used: fmtNumber(stats.used_this_month), limit: fmtNumber(stats.limit_month) })}
                  {atLimit && <span className="ms-2 font-medium text-warning">{t('limit_reached', { limit: fmtNumber(stats.limit_month) })}</span>}
                </p>
              )}
              <DataTable<QuoteListRow>
                rows={filtered} loading={isLoading} rowKey={r => r.id} minWidth={860} caption={t('title')}
                onRowClick={r => router.push(`/dashboard/quotes/${r.id}`)}
                empty={quotes.length ? (
                  <EmptyState size="sm" icon={DocumentTextIcon} title={t('no_results')} description={t('no_results_desc')} />
                ) : (
                  <EmptyState icon={DocumentTextIcon} title={t('empty_title')} description={t('empty_desc')}
                    action={canEdit ? <Button icon={PlusIcon} href="/dashboard/quotes/new">{t('empty_action')}</Button> : undefined} />
                )}
                columns={[
                  {
                    key: 'quote', header: t('col_quote'), cell: r => (
                      <div className="min-w-0">
                        <p className="font-semibold text-ink" dir="ltr">{r.number}</p>
                        <p className="max-w-[220px] truncate text-xs text-muted">{r.title || fmtDate(r.created_at)}</p>
                      </div>
                    ),
                  },
                  {
                    key: 'customer', header: t('col_customer'), cell: r => (
                      <div className="min-w-0">
                        <p className="max-w-[200px] truncate font-medium text-ink">{r.customer_name || r.customer_company || '—'}</p>
                        {r.customer_phone && <p className="text-xs text-muted"><bdi dir="ltr">+{r.customer_phone}</bdi></p>}
                      </div>
                    ),
                  },
                  { key: 'total', header: t('col_total'), align: 'end', cell: r => <span className="tabular font-semibold text-ink">{money(r.total, r.currency)}</span> },
                  { key: 'status', header: t('col_status'), cell: r => <Badge tone={STATUS_TONE[r.status]} dot>{t(`s_${r.status}`)}</Badge> },
                  {
                    key: 'activity', header: t('col_activity'), hideBelow: 'md', cell: r => (
                      <span className="text-[13px] text-muted">
                        {r.status === 'accepted' && r.accepted_at ? fmtRelative(r.accepted_at)
                          : r.status === 'declined' && r.declined_at ? fmtRelative(r.declined_at)
                          : r.view_count > 0 ? t('opened_times', { n: fmtNumber(r.view_count), time: fmtRelative(r.last_viewed_at) })
                          : r.sent_at ? t('not_opened') : t('never_sent')}
                      </span>
                    ),
                  },
                  { key: 'valid', header: t('col_valid'), hideBelow: 'lg', cell: r => <span className="text-[13px] text-muted">{fmtDate(r.valid_until)}</span> },
                ]}
              />
            </Card>
          </>
        )}
      </div>
    </DashboardLayout>
  )
}
