import React, { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, ArrowTopRightOnSquareIcon, BanknotesIcon, ChartBarIcon, ChartPieIcon, ClockIcon, CurrencyDollarIcon, FaceSmileIcon,
  FunnelIcon, MegaphoneIcon, PresentationChartLineIcon, ScaleIcon, ShoppingCartIcon, TableCellsIcon, TrophyIcon, TruckIcon, UserGroupIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Card, CardHeader, Dropdown, EmptyState, PageHeader, Skeleton, StatCard, Table, TBody, TD, TH, THead, TR, Tabs, cn } from '@/components/ui'
import { Columns, Funnel, HBars, Pie } from '@/components/reports/charts'
import {
  DEFAULT_FILTERS, ErrorCard, FilterNote, Filters, LockedCard, SectionNote, errorCode, filterParams, useBucketLabel, useFilterNames, useFmt, useSourceLabel, type FilterState,
} from '@/components/reports/shared'
import { downloadBlob } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/reports/sales'
import common from '@/locales/dashboard/reports/common'
import { ignoredFilters } from '@/lib/reports/core/widgets'
import type { SalesReport } from '@/lib/reports/data'

interface Resp { report: SalesReport; access: { advanced: boolean; dashboards: boolean; goals: boolean; bi: boolean } }
type TabId = 'overview' | 'pipeline' | 'revenue' | 'team'

const RELATED = [
  { href: '/dashboard/commerce/reports', key: 'rel_commerce', icon: ShoppingCartIcon },
  { href: '/dashboard/crm/ads', key: 'rel_ads', icon: MegaphoneIcon },
  { href: '/dashboard/crm/cod', key: 'rel_cod', icon: TruckIcon },
  { href: '/dashboard/cart-recovery', key: 'rel_carts', icon: ShoppingCartIcon },
  { href: '/dashboard/csat', key: 'rel_csat', icon: FaceSmileIcon },
  { href: '/dashboard/messaging-costs', key: 'rel_costs', icon: BanknotesIcon },
  { href: '/dashboard/analytics', key: 'rel_messages', icon: ChartBarIcon },
] as const

export default function SalesReportsPage() {
  const { t, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const f = useFmt()
  const sourceLabel = useSourceLabel()
  const bucketLabel = useBucketLabel()
  const filterNames = useFilterNames()
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS)
  const [tab, setTab] = useState<TabId>('overview')
  const [exporting, setExporting] = useState(false)
  const params = filterParams(filters)
  const ready = filters.preset !== 'custom' || (!!filters.from && !!filters.to)
  const q = useQuery<Resp>(['reports-sales', params], () => axios.get('/api/reports/sales', { params }).then(r => r.data), {
    keepPreviousData: true, enabled: ready, staleTime: 30000,
    retry: (n, e) => n < 1 && ![401, 403, 503].includes(Number((e as { response?: { status?: number } })?.response?.status)),
  })
  const r = q.data?.report
  // The last answer keeps the filters complete when the report of a new choice fails to load.
  const last = useRef<Resp>()
  if (q.data) last.current = q.data
  const options = last.current?.report.options
  const advanced = !!last.current?.access.advanced
  const failed = q.isError && !r
  const blocked = failed && ['plan_feature', 'member_forbidden', 'not_migrated'].includes(errorCode(q.error))
  const view = failed ? null : tab
  const cur = r?.currency || 'USD'
  const k = r?.kpis
  const loading = q.isLoading || !r

  const trend = (x?: { change: number | null }) => (x && x.change !== null ? x.change : undefined)
  const trendLabel = r?.compare_mode === 'year' ? tc('vs_year') : tc('vs_previous')

  const exportFile = async (format: 'csv' | 'xlsx', section?: string) => {
    setExporting(true)
    try {
      const resp = await axios.get('/api/reports/export', { params: { ...params, format, ...(section ? { section } : {}) }, responseType: 'blob' })
      const name = /filename="([^"]+)"/.exec(String(resp.headers['content-disposition'] || ''))?.[1] || `report.${format}`
      downloadBlob(name, resp.data as Blob)
    } catch {
      toast.error(t('export_failed'))
    } finally { setExporting(false) }
  }

  const series = useMemo(() => (r ? r.series.map((s, i) => ({
    key: s.bucket, label: bucketLabel(s.bucket, r.granularity), value: s.value, display: f.money(s.value, cur),
    prev: r.prev_series?.[i]?.value ?? null, prevDisplay: r.prev_series?.[i] ? f.money(r.prev_series[i].value, cur) : undefined,
  })) : []), [r, cur]) // eslint-disable-line react-hooks/exhaustive-deps

  const forecastLabel = (m: string) => (m === 'overdue' ? tc('month_overdue') : m === 'later' ? tc('month_later') : m === 'none' ? tc('month_none') : bucketLabel(m, 'month'))
  const teamIgnores = ignoredFilters('conversations', r?.filters || {})
  const funnelIn = r && r.options.pipelines.length > 1 && r.options.pipelines.find(p => p.id === r.funnel?.pipeline_id)?.name
  const cannotExport = !r || !ready
  const empty = r && !r.pipeline.open_count && !r.win.won && !r.win.lost && !(k?.new_deals.value)

  const tabs = [
    { id: 'overview', label: t('tab_overview') },
    { id: 'pipeline', label: t('tab_pipeline') },
    { id: 'revenue', label: t('tab_revenue') },
    { id: 'team', label: t('tab_team') },
  ]

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={(
            <Dropdown label={t('export')} align="end"
              triggerClassName="h-9 border border-line-strong bg-surface px-3.5 text-[13px] font-medium text-ink hover:bg-surface-2"
              trigger={<><ArrowDownTrayIcon className="h-4 w-4" aria-hidden="true" />{exporting ? t('exporting') : t('export')}</>}
              items={[
                { label: t('export_xlsx'), icon: TableCellsIcon, onClick: () => { void exportFile('xlsx') }, disabled: cannotExport || !advanced, hint: advanced ? undefined : tc('advanced_only') },
                { label: t('export_csv_summary'), icon: ArrowDownTrayIcon, onClick: () => { void exportFile('csv', 'summary') }, disabled: cannotExport, divider: true },
                { label: t('export_csv_series'), icon: ArrowDownTrayIcon, onClick: () => { void exportFile('csv', 'series') }, disabled: cannotExport },
                { label: t('export_csv_pipeline'), icon: ArrowDownTrayIcon, onClick: () => { void exportFile('csv', 'pipeline') }, disabled: cannotExport },
                { label: t('export_csv_lost'), icon: ArrowDownTrayIcon, onClick: () => { void exportFile('csv', 'lost_reasons') }, disabled: cannotExport },
                { label: t('export_csv_agents'), icon: ArrowDownTrayIcon, onClick: () => { void exportFile('csv', 'agents') }, disabled: cannotExport || !advanced, hint: advanced ? undefined : tc('advanced_only') },
              ]} />
          )} />

        {blocked ? <ErrorCard error={q.error} onRetry={() => q.refetch()} lockedTitle={t('locked_title')} lockedDescription={t('locked_desc')} /> : (
          <>
            <Card padding="sm" className="sm:p-5">
              <Filters value={filters} onChange={setFilters} advanced={advanced}
                pipelines={options?.pipelines || []} members={options?.members || []} sources={options?.sources || []} />
              {r && (
                <p className="mt-3 text-xs text-muted">
                  {t('period_line', { from: fmtDate(`${r.range.from}T12:00:00`), to: fmtDate(`${r.range.to}T12:00:00`) })}
                  {r.compare && <> · {t('compare_line', { from: fmtDate(`${r.compare.from}T12:00:00`), to: fmtDate(`${r.compare.to}T12:00:00`) })}</>}
                  {' · '}{tc('currency_note', { currency: cur })}
                </p>
              )}
            </Card>

            {failed ? <ErrorCard error={q.error} onRetry={() => q.refetch()} />
              : <Tabs value={tab} onChange={v => setTab(v as TabId)} tabs={tabs} aria-label={t('tabs_aria')} idPrefix="rpt" />}

            {r && r.unconverted > 0 && <SectionNote>{tc('unconverted', { n: f.num(r.unconverted) })}</SectionNote>}

            {view === 'overview' && (
              <div id="rpt-panel-overview" role="tabpanel" aria-labelledby="rpt-tab-overview" className="flex flex-col gap-6">
                <div className="grid grid-cols-1 gap-3 min-[460px]:grid-cols-2 sm:gap-3.5 lg:grid-cols-3">
                  <StatCard loading={loading} label={t('k_revenue')} icon={CurrencyDollarIcon} value={f.money(k?.revenue.value, cur, true)} trend={trend(k?.revenue)} trendLabel={trendLabel}
                    sparkline={series.length > 1 ? series.map(s => s.value) : undefined} />
                  <StatCard loading={loading} label={t('k_won')} icon={TrophyIcon} value={f.num(k?.deals_won.value ?? 0)} trend={trend(k?.deals_won)} trendLabel={trendLabel} />
                  <StatCard loading={loading} label={t('k_win_rate')} icon={ScaleIcon} value={f.pct(k?.win_rate.value)} trend={trend(k?.win_rate)} trendLabel={trendLabel}
                    sub={r ? t('k_win_rate_sub', { won: f.num(r.win.won), lost: f.num(r.win.lost) }) : undefined} />
                  <StatCard loading={loading} label={t('k_avg_deal')} icon={BanknotesIcon} value={f.money(k?.avg_deal.value, cur, true)} trend={trend(k?.avg_deal)} trendLabel={trendLabel} />
                  <StatCard loading={loading} label={t('k_pipeline')} icon={FunnelIcon} value={f.money(k?.pipeline_value.value, cur, true)}
                    sub={r ? t('k_weighted', { v: f.money(r.pipeline.weighted_value, cur, true) }) : undefined} subTone="brand" />
                  <StatCard loading={loading} label={t('k_new_deals')} icon={PresentationChartLineIcon} value={f.num(k?.new_deals.value ?? 0)} trend={trend(k?.new_deals)} trendLabel={trendLabel} />
                </div>

                {empty ? (
                  <EmptyState variant="card" icon={ChartBarIcon} title={t('empty_title')} description={t('empty_desc')} />
                ) : (
                  <>
                    <Card>
                      <CardHeader className="!px-0 !pt-0" title={t('revenue_title')} subtitle={t('revenue_sub')} icon={ChartBarIcon} />
                      <div className="mt-2">
                        {loading ? <Skeleton className="h-56" /> : r.win.won === 0 && !(r.prev_series || []).some(s => s.value > 0) ? (
                          <EmptyState size="sm" icon={ChartBarIcon} title={t('no_won_title')} description={t('no_won_desc')} />
                        ) : (
                          <Columns cols={series} height={220} ariaLabel={t('revenue_aria', { currency: cur })} currentLabel={tc('current_period')} previousLabel={r.compare ? tc('previous_period') : undefined} />
                        )}
                      </div>
                    </Card>

                    <div className="grid items-start gap-5 lg:grid-cols-2">
                      <Card>
                        <CardHeader className="!px-0 !pt-0" title={t('pipeline_title')} subtitle={t('pipeline_sub', { n: f.num(r?.pipeline.open_count ?? 0) })} icon={FunnelIcon} />
                        <div className="mt-3">
                          {loading ? <Skeleton className="h-48" /> : r.pipeline.open_count === 0 ? (
                            <EmptyState size="sm" icon={FunnelIcon} title={t('no_open_title')} description={t('no_open_desc')} action={<Link className="text-sm font-medium text-link" href="/dashboard/crm/deals">{t('open_deals_link')}</Link>} />
                          ) : (
                            <HBars ariaLabel={t('pipeline_title')} items={r.pipeline.by_stage.filter(s => s.count > 0).map(s => ({
                              key: s.stage_id, label: s.name, value: s.value, display: f.money(s.value, cur, true),
                              sub: t('stage_sub', { n: f.num(s.count), w: f.money(s.weighted, cur, true) }),
                            }))} />
                          )}
                        </div>
                      </Card>
                      <Card>
                        <CardHeader className="!px-0 !pt-0" title={t('forecast_title')} subtitle={t('forecast_sub')} icon={PresentationChartLineIcon} />
                        <div className="mt-3">
                          {loading ? <Skeleton className="h-48" /> : r.pipeline.open_count === 0 ? (
                            <p className="py-6 text-center text-sm text-muted">{t('forecast_empty')}</p>
                          ) : (
                            <Table minWidth={280} dense caption={t('forecast_title')}>
                              <THead><TR><TH>{t('col_close')}</TH><TH align="end">{t('col_deals')}</TH><TH align="end" className="hidden sm:table-cell">{t('col_value')}</TH><TH align="end">{t('col_weighted')}</TH></TR></THead>
                              <TBody>
                                {r.pipeline.forecast.filter(m => m.count > 0).map(m => (
                                  <TR key={m.month}>
                                    <TD className={cn('font-medium', m.month === 'overdue' ? 'text-danger' : 'text-ink')}>{forecastLabel(m.month)}</TD>
                                    <TD align="end" className="tabular">{f.num(m.count)}</TD>
                                    <TD align="end" className="tabular hidden sm:table-cell">{f.money(m.value, cur, true)}</TD>
                                    <TD align="end" className="tabular font-semibold text-ink">{f.money(m.weighted, cur, true)}</TD>
                                  </TR>
                                ))}
                              </TBody>
                            </Table>
                          )}
                        </div>
                      </Card>
                    </div>

                    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                      <Card>
                        <CardHeader className="!px-0 !pt-0" title={t('lost_title')} subtitle={r ? t('lost_sub', { n: f.num(r.win.lost), v: f.money(r.win.lost_value, cur, true) }) : undefined} icon={XCircleIcon} />
                        <div className="mt-3">
                          {loading ? <Skeleton className="h-36" /> : r.win.lost_reasons.length === 0 ? (
                            <p className="py-6 text-center text-sm text-muted">{t('lost_empty')}</p>
                          ) : (
                            <Pie size={132} otherLabel={tc('other')} centerLabel={f.num(r.win.lost)} centerSub={t('lost_center')}
                              items={r.win.lost_reasons.map(x => ({ label: x.reason || tc('no_reason'), value: x.count }))}
                              format={(v, pct) => `${f.num(v)} (${f.num(Math.round(pct))}%)`} />
                          )}
                        </div>
                      </Card>
                      <Card>
                        <CardHeader className="!px-0 !pt-0" title={t('cycle_title')} icon={ClockIcon} />
                        <dl className="mt-3 grid grid-cols-2 gap-4">
                          <div><dt className="text-xs text-muted">{t('cycle_avg')}</dt><dd className="tabular mt-1 text-2xl font-bold text-ink">{loading ? <Skeleton className="h-8 w-16" /> : f.days(k?.sales_cycle.value)}</dd></div>
                          <div><dt className="text-xs text-muted">{t('k_orders_revenue')}</dt><dd className="tabular mt-1 text-2xl font-bold text-ink">{loading ? <Skeleton className="h-8 w-20" /> : f.money(k?.orders_revenue.value, cur, true)}<FilterNote metric="orders_revenue" filters={r?.filters} /></dd></div>
                          <div><dt className="text-xs text-muted">{t('k_open_tasks')}</dt><dd className="tabular mt-1 text-lg font-semibold text-ink">{f.num(k?.open_tasks.value ?? 0)}<FilterNote metric="open_tasks" filters={r?.filters} /></dd></div>
                          <div><dt className="text-xs text-muted">{t('k_overdue_tasks')}</dt><dd className={cn('tabular mt-1 text-lg font-semibold', (k?.overdue_tasks.value || 0) > 0 ? 'text-danger' : 'text-ink')}>{f.num(k?.overdue_tasks.value ?? 0)}<FilterNote metric="overdue_tasks" filters={r?.filters} /></dd></div>
                        </dl>
                        {!advanced && <p className="mt-4 border-t border-line-soft pt-3 text-xs text-muted">{t('cycle_locked')}</p>}
                      </Card>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab !== 'overview' && !advanced && !loading && <LockedCard title={t('locked_title')} description={t('locked_desc')} />}

            {view === 'pipeline' && (advanced || loading) && (
              <div id="rpt-panel-pipeline" role="tabpanel" aria-labelledby="rpt-tab-pipeline" className="grid items-start gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader className="!px-0 !pt-0" title={t('funnel_title')} subtitle={[t('funnel_sub'), funnelIn].filter(Boolean).join(' · ')} icon={FunnelIcon} />
                  <div className="mt-3">
                    {loading ? <Skeleton className="h-56" /> : !r.funnel || r.funnel.total === 0 ? (
                      <p className="py-6 text-center text-sm text-muted">{t('funnel_empty')}</p>
                    ) : (
                      <>
                        <Funnel ariaLabel={t('funnel_title')} conversionLabel={p => tc('conversion', { pct: p })}
                          steps={[...r.funnel.steps.map(s => ({ key: s.stage_id, label: s.name, value: s.reached, display: f.num(s.reached), conversion: s.conversion === null ? null : f.pct(s.conversion) })),
                            { key: '__won', label: t('won'), value: r.funnel.won, display: f.num(r.funnel.won), conversion: null }]} />
                        <p className="mt-4 text-sm text-muted">{t('funnel_summary', { total: f.num(r.funnel.total), won: f.num(r.funnel.won), pct: f.pct(r.funnel.win_conversion) })}</p>
                      </>
                    )}
                  </div>
                </Card>
                <Card padding="none">
                  <CardHeader title={t('velocity_title')} subtitle={t('velocity_sub')} icon={ClockIcon} />
                  {loading ? <div className="p-5"><Skeleton className="h-48" /></div> : !(r.velocity || []).length ? (
                    <p className="px-5 pb-6 text-sm text-muted">{t('velocity_empty')}</p>
                  ) : (
                    <Table minWidth={460} dense caption={t('velocity_title')}>
                      <THead><TR><TH>{t('col_stage')}</TH><TH align="end">{t('col_avg_days')}</TH><TH align="end">{t('col_median')}</TH><TH align="end">{t('col_open_now')}</TH></TR></THead>
                      <TBody>
                        {(r.velocity || []).map(v => (
                          <TR key={v.stage_id}>
                            <TD className="font-medium text-ink">{v.name}</TD>
                            <TD align="end" className="tabular font-semibold text-ink">{f.days(v.avg_days)}</TD>
                            <TD align="end" className="tabular">{f.days(v.median_days)}</TD>
                            <TD align="end" className="tabular">{v.open_now ? t('open_now_cell', { n: f.num(v.open_now), d: f.days(v.open_avg_age_days) }) : '—'}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  )}
                </Card>
              </div>
            )}

            {view === 'revenue' && (advanced || loading) && (
              <div id="rpt-panel-revenue" role="tabpanel" aria-labelledby="rpt-tab-revenue" className="grid items-start gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader className="!px-0 !pt-0" title={t('by_source_title')} subtitle={t('by_source_sub')} icon={ChartPieIcon}
                    action={<Link href="/dashboard/crm/ads" className="inline-flex items-center gap-1 text-xs font-medium text-link">{t('ads_roi_link')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" /></Link>} />
                  <div className="mt-3">
                    {loading ? <Skeleton className="h-40" /> : !(r.by_source || []).length ? <p className="py-6 text-center text-sm text-muted">{t('no_won_desc')}</p> : (
                      <Pie otherLabel={tc('other')} centerLabel={f.money(r.win.won_value, cur, true)} centerSub={t('k_revenue')}
                        items={(r.by_source || []).map(x => ({ label: sourceLabel(x.key), value: x.value }))}
                        format={(v, pct) => `${f.money(v, cur, true)} (${f.num(Math.round(pct))}%)`} />
                    )}
                  </div>
                </Card>
                <Card>
                  <CardHeader className="!px-0 !pt-0" title={t('by_owner_title')} icon={UserGroupIcon} />
                  <div className="mt-3">
                    {loading ? <Skeleton className="h-40" /> : !(r.by_owner || []).length ? <p className="py-6 text-center text-sm text-muted">{t('no_won_desc')}</p> : (
                      <HBars ranked items={(r.by_owner || []).map(x => ({ key: x.key || 'none', label: x.name || tc('unassigned'), value: x.value, display: f.money(x.value, cur, true), sub: t('deals_n', { n: f.num(x.count) }) }))} />
                    )}
                  </div>
                </Card>
                <Card className="lg:col-span-2">
                  <CardHeader className="!px-0 !pt-0" title={t('by_product_title')} subtitle={t('by_product_sub')} icon={ShoppingCartIcon}
                    action={<Link href="/dashboard/commerce/reports" className="inline-flex items-center gap-1 text-xs font-medium text-link">{t('rel_commerce')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" /></Link>} />
                  <FilterNote metric="revenue_by_product" filters={r?.filters} />
                  <div className="mt-3">
                    {loading ? <Skeleton className="h-40" /> : !(r.by_product || []).length ? <p className="py-6 text-center text-sm text-muted">{t('by_product_empty')}</p> : (
                      <HBars ranked items={(r.by_product || []).slice(0, 12).map(x => ({ key: x.key, label: x.name, value: x.value, display: f.money(x.value, cur, true), sub: t('qty_n', { n: f.num(x.quantity) }) }))} />
                    )}
                  </div>
                </Card>
              </div>
            )}

            {view === 'team' && (advanced || loading) && (
              <div id="rpt-panel-team" role="tabpanel" aria-labelledby="rpt-tab-team" className="flex flex-col gap-5">
                {teamIgnores.length > 0 && <p className="text-sm text-muted">{t('team_not_filtered', { filters: filterNames(teamIgnores) })}</p>}
                <div className="grid grid-cols-1 gap-3 min-[460px]:grid-cols-2 sm:gap-3.5 lg:grid-cols-4">
                  <StatCard loading={loading} label={t('k_response')} icon={ClockIcon} value={f.minutes(r?.team_response?.avg_response_min)} sub={r?.team_response ? t('k_response_sub', { n: f.minutes(r.team_response.median_response_min) }) : undefined} />
                  <StatCard loading={loading} label={t('k_answered')} icon={UserGroupIcon} value={f.num(r?.team_response?.answered ?? 0)} sub={r?.team_response?.unanswered ? t('k_unanswered', { n: f.num(r.team_response.unanswered) }) : undefined} subTone="warning" />
                  <StatCard loading={loading} label={t('k_csat')} icon={FaceSmileIcon} value={f.pct(r?.csat?.csat_pct)} sub={r?.csat?.answers ? t('k_csat_sub', { n: f.num(r.csat.answers) }) : t('k_csat_none')} href="/dashboard/csat" />
                  <StatCard loading={loading} label={t('k_revenue')} icon={CurrencyDollarIcon} value={f.money(k?.revenue.value, cur, true)} />
                </div>
                <Card padding="none">
                  <CardHeader title={t('agents_title')} subtitle={t('agents_sub')} icon={UserGroupIcon} />
                  {loading ? <div className="p-5"><Skeleton className="h-48" /></div> : !(r.agents || []).length ? (
                    <p className="px-5 pb-6 text-sm text-muted">{t('agents_empty')}</p>
                  ) : (
                    <Table minWidth={760} caption={t('agents_title')}>
                      <THead><TR>
                        <TH>{t('col_member')}</TH><TH align="end">{t('col_conversations')}</TH><TH align="end">{t('col_messages')}</TH>
                        <TH align="end">{t('col_response')}</TH><TH align="end">{t('col_won')}</TH><TH align="end">{t('col_revenue')}</TH><TH align="end">{t('col_csat')}</TH>
                      </TR></THead>
                      <TBody>
                        {(r.agents || []).map(a => (
                          <TR key={a.member_id}>
                            <TD className="font-medium text-ink">{a.name}</TD>
                            <TD align="end" className="tabular">{f.num(a.conversations)}</TD>
                            <TD align="end" className="tabular">{f.num(a.messages_sent)}</TD>
                            <TD align="end" className="tabular">{a.avg_response_min === null ? '—' : <span className={cn(a.avg_response_min > 60 ? 'text-warning' : 'text-ink')}>{f.minutes(a.avg_response_min)}</span>}</TD>
                            <TD align="end" className="tabular">{f.num(a.deals_won)}</TD>
                            <TD align="end" className="tabular font-semibold text-ink">{f.money(a.revenue, cur, true)}</TD>
                            <TD align="end" className="tabular">{a.csat_pct === null ? '—' : <Badge tone={a.csat_pct >= 80 ? 'success' : a.csat_pct >= 60 ? 'warning' : 'danger'}>{f.pct(a.csat_pct)}</Badge>}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  )}
                </Card>
                <p className="text-xs text-muted">{t('agents_note')}</p>
              </div>
            )}

            <section aria-labelledby="rel-h">
              <h2 id="rel-h" className="eyebrow mb-3">{t('related')}</h2>
              <div className="flex flex-wrap gap-2.5">
                {RELATED.map(x => (
                  <Link key={x.href} href={x.href} className="group flex min-w-0 max-w-full items-center gap-2.5 rounded-card border border-line bg-surface py-2.5 pe-4 ps-2.5 text-sm font-medium text-ink shadow-card transition hover:shadow-card-hover">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><x.icon className="h-4 w-4" aria-hidden="true" /></span>
                    <span className="min-w-0 truncate">{t(x.key)}</span>
                  </Link>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </DashboardLayout>
  )
}
