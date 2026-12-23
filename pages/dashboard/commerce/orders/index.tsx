import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import { CalendarDaysIcon, ClockIcon, PlusIcon, ShoppingBagIcon, ShieldCheckIcon, UserIcon, XMarkIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, DataTable, EmptyState, PageHeader, SearchInput, StatCard, Tabs } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { CommerceGate, OrderStatusBadge, PaymentStatusBadge, Pagination, labelOf, useMoney } from '@/components/commerce/shared'
import { OrderFormModal } from '@/components/commerce/OrderFormModal'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/commerce/orders'
import common from '@/locales/dashboard/commerce/common'

interface OrderListRow {
  id: string; number: number; customer_name: string | null; customer_phone: string | null; status: string; payment_status: string
  total: number; currency: string; created_at: string; source: string; approval_status: string; payment_method: string | null
}
interface ListResponse { orders: OrderListRow[]; total: number; page: number; limit: number; counts: Record<string, number> }

const TABS = ['open', 'all', 'new', 'confirmed', 'paid', 'shipped', 'delivered', 'cancelled', 'returned', 'approval'] as const

export default function OrdersPage() {
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const router = useRouter()
  const { can } = usePermissions()
  const canEdit = can('commerce', 'edit')
  const [tab, setTab] = useState<string>('open')
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(1)
  const [showNew, setShowNew] = useState(false)
  useEffect(() => { const id = setTimeout(() => { setDebounced(search); setPage(1) }, 300); return () => clearTimeout(id) }, [search])
  // Links from a chat (?contact_id=) or a search (?q=) are about all orders, the finished ones too.
  const contact = typeof router.query.contact_id === 'string' ? router.query.contact_id : ''
  const linked = typeof router.query.q === 'string' ? router.query.q : ''
  useEffect(() => { if (linked) setSearch(linked); if (linked || contact) { setTab('all'); setPage(1) } }, [linked, contact])
  useEffect(() => { if (router.query.new === '1') setShowNew(true) }, [router.query.new])

  const { data, isLoading, isError, refetch } = useQuery<ListResponse>(['commerce-orders', tab, debounced, page, contact], () =>
    axios.get('/api/commerce/orders', { params: { status: tab === 'all' ? '' : tab, q: debounced, page, limit: 25, contact_id: contact || undefined } }).then(r => r.data), { keepPreviousData: true, enabled: router.isReady })
  const { data: todayData } = useQuery<ListResponse>(['commerce-orders', 'today'], () => axios.get('/api/commerce/orders', { params: { from: 'today', to: 'today', limit: 1 } }).then(r => r.data))
  const { data: unpaidData } = useQuery<ListResponse>(['commerce-orders', 'unpaid'], () => axios.get('/api/commerce/orders', { params: { payment: 'pending', limit: 1 } }).then(r => r.data))

  const counts = data?.counts || {}
  const open = (counts.new || 0) + (counts.confirmed || 0) + (counts.paid || 0) + (counts.shipped || 0)

  return (
    <DashboardLayout>
      <CommerceGate>
        {() => (
          <div className="flex flex-col gap-6">
            <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
              actions={canEdit ? <Button icon={PlusIcon} onClick={() => setShowNew(true)}>{t('new_order')}</Button> : <Badge>{tc('view_only')}</Badge>} />

            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
              <StatCard loading={isLoading} label={t('stat_open')} value={fmtNumber(open)} icon={ShoppingBagIcon} />
              <StatCard loading={!unpaidData} label={t('stat_unpaid')} value={fmtNumber(unpaidData?.total ?? 0)} icon={ClockIcon} subTone="warning" />
              <StatCard loading={!todayData} label={t('stat_today')} value={fmtNumber(todayData?.total ?? 0)} icon={CalendarDaysIcon} />
              <StatCard loading={isLoading} label={t('tab_approval')} value={fmtNumber(counts.approval || 0)} icon={ShieldCheckIcon} />
            </div>

            <Card padding="none">
              <div className="flex flex-col gap-3 px-4 pt-4 sm:px-6">
                <div className="-mx-1 overflow-x-auto scrollbar-none">
                  <Tabs idPrefix="orders" value={tab} onChange={v => { setTab(v); setPage(1) }} size="sm"
                    tabs={TABS.filter(x => x !== 'approval' || counts.approval).map(x => ({
                      id: x, label: x === 'open' ? t('tab_open') : x === 'all' ? t('tab_all') : x === 'approval' ? t('tab_approval') : tc(`st_${x}` as 'st_new'),
                      count: x === 'open' ? open : x === 'all' ? counts.all : counts[x] || undefined,
                    }))} />
                </div>
                {contact && (
                  <Button size="xs" variant="secondary" icon={UserIcon} iconEnd={XMarkIcon} className="self-start" aria-label={t('one_customer_clear')}
                    onClick={() => { setPage(1); router.replace('/dashboard/commerce/orders', undefined, { shallow: true }) }}>
                    <span dir="auto">{data?.orders[0]?.customer_name || (data?.orders[0]?.customer_phone ? `+${data.orders[0].customer_phone}` : t('one_customer'))}</span>
                  </Button>
                )}
                <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} size="sm" wrapperClassName="w-full sm:max-w-md" aria-label={t('search_ph')} />
              </div>
              <div className="mt-3">
                {isError ? <LoadError onRetry={() => refetch()} /> : (
                  <DataTable<OrderListRow>
                    rows={data?.orders} loading={isLoading} rowKey={o => o.id} minWidth={560} caption={t('title')}
                    onRowClick={o => router.push(`/dashboard/commerce/orders/${o.id}`)}
                    empty={debounced || contact || (tab !== 'open' && tab !== 'all') ? (
                      <EmptyState size="sm" icon={ShoppingBagIcon} title={t('empty_filtered')} description={t('empty_filtered_desc')} />
                    ) : counts.all ? (
                      <EmptyState size="sm" icon={ShoppingBagIcon} title={t('empty_open')} description={t('empty_open_desc')} action={<Button size="sm" variant="secondary" onClick={() => { setTab('all'); setPage(1) }}>{t('empty_open_all')}</Button>} />
                    ) : (
                      <EmptyState icon={ShoppingBagIcon} title={t('empty_title')} description={t('empty_desc')}
                        action={canEdit ? <Button icon={PlusIcon} onClick={() => setShowNew(true)}>{t('new_order')}</Button> : undefined} />
                    )}
                    columns={[
                      {
                        key: 'order', header: t('col_order'),
                        cell: o => (
                          <div className="flex items-center gap-2">
                            <span className="tabular font-semibold text-ink">#{o.number}</span>
                            {o.approval_status === 'pending' && <Badge size="sm" tone="warning" icon={ShieldCheckIcon}>{t('tab_approval')}</Badge>}
                          </div>
                        ),
                      },
                      {
                        key: 'customer', header: t('col_customer'),
                        cell: o => (
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink">{o.customer_name || <span dir="ltr">+{o.customer_phone}</span>}</p>
                            {o.customer_name && <p className="truncate text-xs text-muted" dir="ltr">+{o.customer_phone}</p>}
                          </div>
                        ),
                      },
                      { key: 'status', header: t('col_status'), cell: o => <OrderStatusBadge status={o.status} size="sm" /> },
                      { key: 'payment', header: t('col_payment'), cell: o => <PaymentStatusBadge status={o.payment_status} size="sm" />, hideBelow: 'sm' },
                      { key: 'source', header: t('col_source'), cell: o => <span className="text-[13px] text-muted">{labelOf(tc, 'src', o.source)}</span>, hideBelow: 'lg' },
                      { key: 'date', header: t('col_date'), cell: o => <span className="text-[13px] text-muted">{fmtDateTime(o.created_at)}</span>, hideBelow: 'md' },
                      { key: 'total', header: t('col_total'), align: 'end', cell: o => <span className="tabular font-semibold text-ink">{money(o.total, o.currency)}</span> },
                    ]}
                  />
                )}
                {data && <Pagination page={data.page} total={data.total} limit={data.limit} onChange={setPage} />}
              </div>
            </Card>
          </div>
        )}
      </CommerceGate>
      <OrderFormModal open={showNew} onClose={() => { setShowNew(false); if (router.query.new) router.replace('/dashboard/commerce/orders', undefined, { shallow: true }) }}
        onCreated={o => router.push(`/dashboard/commerce/orders/${o.id}`)} />
    </DashboardLayout>
  )
}
