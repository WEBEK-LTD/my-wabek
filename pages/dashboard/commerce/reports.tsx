import { useMemo, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { ArrowDownTrayIcon, BanknotesIcon, ChartBarIcon, ReceiptPercentIcon, ShoppingBagIcon, WalletIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { AreaChart, Card, CardHeader, Donut, EmptyState, PageHeader, Skeleton, StatCard, Table, TBody, TD, TH, THead, TR, Tabs, Button, CHART_COLORS } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { downloadCSV } from '@/components/analytics/format'
import { CommerceGate, useMoney } from '@/components/commerce/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/commerce/misc'
import common from '@/locales/dashboard/commerce/common'

interface Report {
  from: string; to: string; base_currency: string; orders: number; sales_base: number; vat_base: number; paid_base: number; average_base: number; unconverted: number
  by_currency: Record<string, { orders: number; sales: number; vat: number; delivery: number; discounts: number; paid: number }>
  by_status: Record<string, number>; by_method: Record<string, number>; by_source: Record<string, number>
  daily: { date: string; orders: number; sales_base: number }[]; top_products: { id: string; name: string; quantity: number; orders: number }[]
}
const RANGES = { '7': 7, '30': 30, '90': 90, '365': 365 } as const
const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)

export default function ReportsPage() {
  const { t, fmtNumber, fmtDate, locale } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const [range, setRange] = useState<keyof typeof RANGES>('30')
  const { data, isLoading, isError, refetch } = useQuery<Report>(['commerce-report', range], () => axios.get('/api/commerce/reports', { params: { from: day(-(RANGES[range] - 1)), to: day(0) } }).then(r => r.data), { keepPreviousData: true })
  const base = data?.base_currency || 'USD'
  const labels = useMemo(() => (data?.daily || []).map(d => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(`${d.date}T12:00:00`))), [data, locale])
  const exportCsv = () => {
    if (!data) return
    downloadCSV(`sales-${data.from}-${data.to}.csv`, [
      [t('rp_currency'), t('rp_orders'), t('rp_sales'), t('rp_vat'), t('rp_delivery'), t('rp_discounts'), t('rp_paid')],
      ...Object.entries(data.by_currency).map(([c, v]) => [c, v.orders, v.sales, v.vat, v.delivery, v.discounts, v.paid]),
    ])
  }
  const statusSegments = Object.entries(data?.by_status || {}).filter(([, n]) => n > 0).map(([s, n], i) => ({ label: tc(`st_${s}` as 'st_new'), value: n, color: CHART_COLORS[i % CHART_COLORS.length] }))
  const sourceSegments = Object.entries(data?.by_source || {}).map(([s, n], i) => ({ label: tc(`src_${s}` as 'src_manual'), value: n, color: CHART_COLORS[(i + 2) % CHART_COLORS.length] }))
  const empty = data && data.orders === 0

  return (
    <DashboardLayout>
      <CommerceGate>
        {() => (
          <div className="flex flex-col gap-6">
            <PageHeader eyebrow={tc('eyebrow')} title={t('rp_title')} description={t('rp_desc', { base })}
              actions={<>
                <Tabs variant="segmented" size="sm" value={range} onChange={v => setRange(v as keyof typeof RANGES)} tabs={(Object.keys(RANGES) as (keyof typeof RANGES)[]).map(k => ({ id: k, label: t(`rp_range_${k}` as 'rp_range_7') }))} />
                <Button variant="secondary" size="sm" icon={ArrowDownTrayIcon} disabled={!data || empty} onClick={exportCsv}>{t('rp_export')}</Button>
              </>} />
            {isError ? <Card><LoadError onRetry={() => refetch()} /></Card> : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
                  <StatCard loading={isLoading} label={t('rp_sales')} value={money(data?.sales_base, base)} icon={BanknotesIcon} sparkline={(data?.daily || []).map(d => d.sales_base)} />
                  <StatCard loading={isLoading} label={t('rp_orders')} value={fmtNumber(data?.orders ?? 0)} icon={ShoppingBagIcon} sub={data ? `${t('rp_avg')}: ${money(data.average_base, base)}` : undefined} />
                  <StatCard loading={isLoading} label={t('rp_vat')} value={money(data?.vat_base, base)} icon={ReceiptPercentIcon} />
                  <StatCard loading={isLoading} label={t('rp_paid')} value={money(data?.paid_base, base)} icon={WalletIcon} />
                </div>
                {data && data.unconverted > 0 && <p className="rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">{t('rp_unconverted', { n: fmtNumber(data.unconverted) })}</p>}
                {empty ? <EmptyState variant="card" icon={ChartBarIcon} title={t('rp_empty')} description={t('rp_empty_desc')} /> : (
                  <>
                    <Card>
                      <CardHeader title={t('rp_daily')} icon={ChartBarIcon} />
                      <div className="mt-4">{isLoading || !data ? <Skeleton className="h-56" /> : <AreaChart height={220} labels={labels} series={[{ name: `${t('rp_sales')} (${base})`, data: data.daily.map(d => d.sales_base) }, { name: t('rp_orders'), data: data.daily.map(d => d.orders), color: CHART_COLORS[1], fill: false }]} ariaLabel={t('rp_daily_aria', { base })} formatValue={v => fmtNumber(v)} />}</div>
                    </Card>
                    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                      <Card padding="none">
                        <div className="px-5 pt-5"><CardHeader title={t('rp_by_currency')} icon={BanknotesIcon} /></div>
                        <div className="mt-3">
                          <Table minWidth={520} caption={t('rp_by_currency')} dense>
                            <THead><TR><TH>{t('rp_currency')}</TH><TH align="end">{t('rp_orders')}</TH><TH align="end">{t('rp_sales')}</TH><TH align="end">{t('rp_vat')}</TH><TH align="end">{t('rp_paid')}</TH></TR></THead>
                            <TBody>
                              {Object.entries(data?.by_currency || {}).map(([c, v]) => (
                                <TR key={c}><TD className="font-semibold text-ink">{c}</TD><TD align="end" className="tabular">{fmtNumber(v.orders)}</TD><TD align="end" className="tabular font-medium text-ink">{money(v.sales, c)}</TD><TD align="end" className="tabular">{money(v.vat, c)}</TD><TD align="end" className="tabular">{money(v.paid, c)}</TD></TR>
                              ))}
                            </TBody>
                          </Table>
                        </div>
                      </Card>
                      <Card padding="none">
                        <div className="px-5 pt-5"><CardHeader title={t('rp_top')} icon={ShoppingBagIcon} /></div>
                        <ol className="mt-3 divide-y divide-line-soft">
                          {(data?.top_products || []).map((p, i) => (
                            <li key={p.id} className="flex items-center gap-3 px-5 py-2.5">
                              <span className="tabular flex h-7 w-7 items-center justify-center rounded-full bg-surface-3 text-xs font-semibold text-muted">{fmtNumber(i + 1)}</span>
                              <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{p.name}</span>
                              <span className="tabular text-sm text-muted">{t('rp_qty')} {fmtNumber(p.quantity)}</span>
                            </li>
                          ))}
                        </ol>
                      </Card>
                      <Card>
                        <CardHeader title={t('rp_by_status')} icon={ShoppingBagIcon} />
                        <div className="mt-4">{statusSegments.length ? <Donut legend="side" size={140} segments={statusSegments} centerLabel={fmtNumber(statusSegments.reduce((a, s) => a + s.value, 0))} formatValue={s => fmtNumber(s.value)} /> : <Skeleton className="h-36" />}</div>
                      </Card>
                      <Card>
                        <CardHeader title={t('rp_sources')} icon={ChartBarIcon} />
                        <div className="mt-4">{sourceSegments.length ? <Donut legend="side" size={140} segments={sourceSegments} centerLabel={fmtNumber(data?.orders ?? 0)} formatValue={s => fmtNumber(s.value)} /> : <Skeleton className="h-36" />}</div>
                        {data && Object.keys(data.by_method).length > 0 && (
                          <div className="mt-5 border-t border-line-soft pt-4">
                            <p className="mb-2 text-xs font-medium text-muted">{t('rp_methods')}</p>
                            <div className="flex flex-wrap gap-1.5">{Object.entries(data.by_method).map(([m, n]) => <span key={m} className="rounded-full bg-surface-2 px-2.5 py-1 text-xs text-body">{tc(`pay_${m}` as 'pay_card')} · <b className="tabular">{fmtNumber(n)}</b></span>)}</div>
                          </div>
                        )}
                      </Card>
                    </div>
                    <p className="text-xs text-muted">{fmtDate(`${data?.from}T12:00:00`)} — {fmtDate(`${data?.to}T12:00:00`)}</p>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </CommerceGate>
    </DashboardLayout>
  )
}
