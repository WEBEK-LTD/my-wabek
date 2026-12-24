// Insights › Overview: KPIs, next-month revenue forecast with its band and
// drivers, churn distribution, segment summary.
import React from 'react'
import { ArrowRightIcon,
  ArrowTrendingUpIcon, BanknotesIcon, ExclamationTriangleIcon, InformationCircleIcon, SparklesIcon, UsersIcon,
} from '@heroicons/react/24/outline'
import { Card, CardHeader, Donut, StatCard, cn } from '@/components/ui'
import type { InsightRun } from '@/lib/insights/compute'
import type { ForecastResult, RfmSegment } from '@/lib/insights/core'
import { SEGMENT_PRIORITY } from '@/lib/insights/core'
import { useInsT, useMoney, SegmentBadge, type InsKey } from './shared'

export interface Features { churn: boolean; rfm: boolean; photo: boolean }

const PART_COLORS = { run_rate: 'bg-[#12B5BE]', pipeline: 'bg-[#B59CF5]', recurring: 'bg-[#8BE07A]' } as const

function monthLabel(iso: string, locale: string, style: 'long' | 'short' = 'long') {
  const m = /^(\d{4})-(\d{2})/.exec(iso || '')
  if (!m) return iso
  try { return new Intl.DateTimeFormat(locale, { month: style, year: style === 'long' ? 'numeric' : undefined, timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1], +m[2] - 1, 1))) } catch { return iso }
}

/** Monthly sales bars + the forecast bar with its 80 % band (time flows left → right). */
function HistoryBars({ history, forecast, money, locale }: {
  history: Array<{ month: string; revenue: number; recurring: number }>; forecast: ForecastResult; money: (v: number, c?: boolean) => string; locale: string
}) {
  const { t } = useInsT()
  const bars = history.map(h => ({ label: monthLabel(h.month, locale, 'short'), value: h.revenue + h.recurring, full: monthLabel(h.month, locale) }))
  const max = Math.max(1, forecast.high, ...bars.map(b => b.value))
  const pct = (v: number) => `${Math.max(1.5, (v / max) * 100)}%`
  return (
    <figure className="mt-2" aria-label={t('history_title')}>
      <div dir="ltr" className="flex h-44 items-end gap-2 sm:gap-3">
        {bars.map(b => (
          <div key={b.label} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
            <span className="text-2xs tabular text-muted">{money(b.value, true)}</span>
            <div className="w-full max-w-[44px] rounded-t-md bg-[#12B5BE]/70" style={{ height: pct(b.value) }} title={`${b.full}: ${money(b.value)}`} />
          </div>
        ))}
        <div className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
          <span className="text-2xs font-semibold tabular text-ink">{money(forecast.total, true)}</span>
          <div className="relative w-full max-w-[44px]" style={{ height: pct(forecast.high) }}>
            <div className="absolute inset-x-0 bottom-0 rounded-t-md border border-dashed border-brand-teal/60 bg-brand-teal/10" style={{ height: '100%' }} aria-hidden="true" />
            <div className="absolute inset-x-1.5 bottom-0 rounded-t-md bg-brand-gradient" style={{ height: `${(forecast.total / Math.max(1, forecast.high)) * 100}%` }} />
            <div className="absolute inset-x-0 border-t-2 border-brand-teal" style={{ bottom: `${(forecast.low / Math.max(1, forecast.high)) * 100}%` }} aria-hidden="true" />
          </div>
        </div>
      </div>
      <div dir="ltr" className="mt-2 flex gap-2 sm:gap-3">
        {bars.map(b => <span key={b.label} className="min-w-0 flex-1 truncate text-center text-2xs text-muted">{b.label}</span>)}
        <span className="min-w-0 flex-1 truncate text-center text-2xs font-semibold text-brand-ink">{t('forecast_label')}</span>
      </div>
      {!bars.length && <figcaption className="mt-2 text-center text-xs text-muted">{t('history_empty')}</figcaption>}
    </figure>
  )
}

export function OverviewTab({ run, features, onTab }: { run: InsightRun; features: Features; onTab: (id: string) => void }) {
  const { t, fmtNumber, locale } = useInsT()
  const money = useMoney(run.currency)
  const f = run.forecast as ForecastResult
  const hasForecast = features.churn && f && typeof f.total === 'number'
  const churn = run.stats.churn || { low: 0, medium: 0, high: 0 }
  const segs = (Object.entries(run.segments || {}) as Array<[RfmSegment, { count: number; revenue: number; clv: number }]>)
    .sort((a, b) => SEGMENT_PRIORITY[a[0]] - SEGMENT_PRIORITY[b[0]])
  const totalRevenue = run.stats.revenue_total || 0
  const parts = hasForecast ? ([
    { k: 'run_rate', v: f.parts.run_rate, label: t('part_run_rate') },
    { k: 'pipeline', v: f.parts.pipeline, label: t('part_pipeline') },
    { k: 'recurring', v: f.parts.recurring, label: t('part_recurring') },
  ] as const) : []
  const partsTotal = parts.reduce((s, p) => s + p.v, 0) || 1

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {hasForecast && (
          <StatCard label={t('kpi_forecast')} value={<span className="tabular">{money(f.total)}</span>} icon={ArrowTrendingUpIcon}
            sub={t('kpi_forecast_band', { low: money(f.low, true), high: money(f.high, true) })} />
        )}
        {features.churn && (
          <StatCard label={t('kpi_at_risk_value')} value={<span className="tabular">{money(run.stats.revenue_at_risk || 0)}</span>} icon={ExclamationTriangleIcon}
            sub={t('kpi_at_risk_sub', { n: fmtNumber(churn.high) })} subTone={churn.high ? 'danger' : 'muted'} />
        )}
        <StatCard label={t('kpi_customers')} value={<span className="tabular">{fmtNumber(run.customers)}</span>} icon={UsersIcon} sub={t('kpi_customers_sub')} />
        <StatCard label={t('kpi_clv')} value={<span className="tabular">{money(run.stats.clv_predicted_total || 0)}</span>} icon={BanknotesIcon} sub={t('kpi_clv_sub')} />
      </div>

      {hasForecast && (
        <Card>
          <h2 className="text-base font-semibold text-ink">{t('forecast_title', { month: monthLabel(f.month, locale) })}</h2>
          <p className="mb-4 mt-1 max-w-3xl text-sm text-muted">{t('forecast_desc')}</p>
          <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
            <div>
              <HistoryBars history={run.stats.history || []} forecast={f} money={money} locale={locale} />
            </div>
            <div className="space-y-4">
              <div>
                <p className="text-3xl font-bold tabular text-ink">{money(f.total)}</p>
                <p className="text-sm text-muted">{t('kpi_forecast_band', { low: money(f.low), high: money(f.high) })}</p>
              </div>
              <div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                  {parts.map(p => <span key={p.k} className={PART_COLORS[p.k]} style={{ width: `${(p.v / partsTotal) * 100}%` }} />)}
                </div>
                <ul className="mt-3 space-y-1.5">
                  {parts.map(p => (
                    <li key={p.k} className="flex items-center gap-2 text-sm">
                      <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', PART_COLORS[p.k])} aria-hidden="true" />
                      <span className="flex-1 text-body">{p.label}</span>
                      <span className="tabular font-medium text-ink">{money(p.v)}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-line-soft bg-surface-2 p-3.5">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                  <InformationCircleIcon className="h-4 w-4" aria-hidden="true" />{t('drivers_title')}
                </p>
                <ul className="space-y-1.5 text-sm text-body">
                  {f.drivers.map(d => (
                    <li key={d.key} className="flex gap-2">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-muted" aria-hidden="true" />
                      <span>{t(`fd_${d.key}` as InsKey, { v: money(d.value), n: fmtNumber(Math.abs(d.value)) })}</span>
                    </li>
                  ))}
                  {!!run.stats.skipped_deals_currency && (
                    <li className="flex gap-2"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-muted" aria-hidden="true" />
                      <span>{t('fd_skipped_currency', { n: fmtNumber(run.stats.skipped_deals_currency) })}</span></li>
                  )}
                </ul>
              </div>
            </div>
          </div>
        </Card>
      )}

      <div className={cn('grid gap-6', features.churn && 'lg:grid-cols-[1fr_1.4fr]')}>
        {features.churn && (
          <Card>
            <CardHeader title={t('churn_title')} />
            <p className="-mt-2 mb-2 text-sm text-muted">{t('churn_desc')}</p>
            <div className="flex justify-center py-2">
              <Donut size={168} legend="bottom"
                segments={[
                  { label: t('level_low'), value: churn.low, color: '#3BB273' },
                  { label: t('level_medium'), value: churn.medium, color: '#F5C26B' },
                  { label: t('level_high'), value: churn.high, color: '#F28B9B' },
                ]}
                centerLabel={fmtNumber(churn.high)} centerSub={t('level_high')} />
            </div>
            <button type="button" onClick={() => onTab('at_risk')} className="mt-2 w-full rounded-xl border border-line-soft px-3 py-2 text-sm font-medium text-link hover:bg-surface-2">
              {t('tab_at_risk')}<ArrowRightIcon className="ms-1 inline h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </button>
          </Card>
        )}
        <Card>
          <CardHeader title={t('segments_title')} />
          <p className="-mt-2 mb-2 text-sm text-muted">{t('segments_desc')}</p>
          {segs.length ? (
            <ul className="divide-y divide-line-soft">
              {segs.slice(0, 6).map(([k, s]) => (
                <li key={k} className="flex items-center gap-3 py-2.5">
                  <SegmentBadge segment={k} />
                  <span className="flex-1" />
                  <span className="text-sm tabular text-body">{t('seg_customers', { n: fmtNumber(s.count) })}</span>
                  <span className="hidden w-28 text-end text-sm tabular text-muted sm:block">{totalRevenue ? t('seg_share', { n: fmtNumber(Math.round((s.revenue / totalRevenue) * 100)) }) : ''}</span>
                </li>
              ))}
            </ul>
          ) : <p className="py-6 text-center text-sm text-muted">{t('segments_empty')}</p>}
          {segs.length > 0 && (
            <button type="button" onClick={() => onTab('segments')} className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-link">
              <SparklesIcon className="h-4 w-4" aria-hidden="true" />{t('tab_segments')}<ArrowRightIcon className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </button>
          )}
        </Card>
      </div>
    </div>
  )
}


