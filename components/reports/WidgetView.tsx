// One dashboard widget's body, drawn from /api/reports/dashboards/data.
import React from 'react'
import { ArrowTrendingDownIcon, ArrowTrendingUpIcon, LockClosedIcon } from '@heroicons/react/20/solid'
import { AreaChart, Table, TBody, TD, TH, THead, TR, cn } from '@/components/ui'
import { Columns, Funnel, HBars, Pie, usePalette } from './charts'
import { useBucketLabel, useFmt, useSourceLabel } from './shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/reports/dashboards'
import common from '@/locales/dashboard/reports/common'
import { metricDef, type Widget } from '@/lib/reports/core/widgets'
import type { WidgetResult } from '@/lib/reports/widget-data'

export const ROW_PX = 148
export const GAP_PX = 16

/** Layout classes: 12 columns on large screens, 2 on tablets, 1 on phones. */
export const SPAN: Record<number, string> = {
  3: 'sm:col-span-1 lg:col-span-3', 4: 'sm:col-span-2 lg:col-span-4', 6: 'sm:col-span-2 lg:col-span-6',
  8: 'sm:col-span-2 lg:col-span-8', 12: 'sm:col-span-2 lg:col-span-12',
}
export const ROWS: Record<number, string> = { 1: 'row-span-1', 2: 'row-span-2', 3: 'row-span-3', 4: 'row-span-4' }

export function WidgetBody({ w, result }: { w: Widget; result?: WidgetResult }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const f = useFmt()
  const sourceLabel = useSourceLabel()
  const bucketLabel = useBucketLabel()
  const { colors, previous } = usePalette()
  if (!result) return null
  if (result.locked) {
    return <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted"><LockClosedIcon className="h-5 w-5" aria-hidden="true" />{t('w_locked')}</div>
  }
  const d = result.data
  const def = metricDef(w.metric)!
  const val = (n: number | null | undefined, compact = true) => f.value(result.value_kind, n, result.currency, compact)
  const bodyH = w.h * ROW_PX + (w.h - 1) * GAP_PX - 78
  if (d.kind === 'empty') return <div className="flex h-full items-center justify-center text-sm text-muted">{t('w_no_data')}</div>

  if (d.kind === 'kpi') {
    const good = d.change === null ? null : def.inverse ? d.change < 0 : d.change >= 0
    const Icon = d.change !== null && d.change < 0 ? ArrowTrendingDownIcon : ArrowTrendingUpIcon
    return (
      <div className="flex h-full flex-col justify-end gap-1.5">
        <span className="tabular text-[30px] font-bold leading-tight tracking-tight text-ink">{val(d.value)}</span>
        {d.change !== null && (
          <span className={cn('tabular inline-flex items-center gap-1 text-xs font-medium', good ? 'text-success' : 'text-danger')}>
            <Icon className="h-3.5 w-3.5" aria-hidden="true" /><span dir="ltr">{d.change > 0 ? '+' : ''}{f.num(d.change)}%</span>
            <span className="font-normal text-muted">{t('trend_vs')}</span>
          </span>
        )}
      </div>
    )
  }

  if (d.kind === 'series') {
    const g = d.points.length > 200 ? 'month' : d.points.length > 1 && Date.parse(d.points[1].key) - Date.parse(d.points[0].key) > 86400000 * 2 ? (Date.parse(d.points[1].key) - Date.parse(d.points[0].key) > 86400000 * 8 ? 'month' : 'week') : 'day'
    const labels = d.points.map(p => bucketLabel(p.key, g))
    if (w.viz === 'line') {
      return (
        <AreaChart height={Math.max(120, bodyH - (d.prev ? 34 : 6))} labels={labels} showLegend={!!d.prev} formatValue={v => val(v, false)} ariaLabel={t(`m_${w.metric}`)}
          series={[{ name: tc('current_period'), data: d.points.map(p => p.value), color: colors[0] }, ...(d.prev ? [{ name: tc('previous_period'), data: d.prev.map(p => p.value), color: previous, fill: false }] : [])]} />
      )
    }
    return <Columns height={Math.max(110, bodyH - (d.prev ? 54 : 26))} ariaLabel={t(`m_${w.metric}`)} currentLabel={tc('current_period')} previousLabel={d.prev ? tc('previous_period') : undefined}
      cols={d.points.map((p, i) => ({ key: p.key, label: labels[i], value: p.value, display: val(p.value, false), prev: d.prev?.[i]?.value ?? null, prevDisplay: d.prev?.[i] ? val(d.prev[i].value, false) : undefined }))} />
  }

  if (d.kind === 'funnel') {
    return <Funnel compact={w.h < 3} ariaLabel={t('m_stage_funnel')} conversionLabel={p => tc('conversion', { pct: p })}
      steps={[...d.steps.map(s => ({ key: s.key, label: s.label, value: s.value, display: f.num(s.value), conversion: s.conversion === null ? null : f.pct(s.conversion) })), { key: '__won', label: t('won_step'), value: d.won, display: f.num(d.won), conversion: null }]} />
  }

  // items
  const label = (it: { key: string; label: string }) => {
    if (w.metric === 'revenue_by_source') return sourceLabel(it.key)
    if (w.metric === 'lost_reasons') return it.label || tc('no_reason')
    if (w.metric === 'revenue_by_owner') return it.label || tc('unassigned')
    if (w.metric === 'weighted_forecast') return it.key === 'overdue' ? tc('month_overdue') : it.key === 'later' ? tc('month_later') : it.key === 'none' ? tc('month_none') : bucketLabel(it.key, 'month')
    return it.label
  }
  const items = d.items
  if (w.viz === 'pie') {
    return <div className="h-full overflow-y-auto" style={{ maxHeight: bodyH }}><Pie size={w.w <= 4 ? 88 : Math.min(132, Math.max(96, bodyH - 20))} otherLabel={tc('other')} items={items.map(it => ({ label: label(it), value: it.value }))} format={(v, p) => `${val(v)} (${f.num(Math.round(p))}%)`} /></div>
  }
  if (w.viz === 'table') {
    return (
      <div className="-mx-5 overflow-y-auto" style={{ maxHeight: bodyH }}>
        <Table minWidth={260} dense caption={t(`m_${w.metric}`)}>
          <THead><TR><TH>{t('col_item')}</TH><TH align="end">{t('col_value')}</TH>{items.some(i => i.sub !== undefined && i.sub !== null) && <TH align="end">{t('col_count')}</TH>}</TR></THead>
          <TBody>
            {items.map(it => (
              <TR key={it.key}>
                <TD className="max-w-[220px] truncate font-medium text-ink">{label(it)}</TD>
                <TD align="end" className="tabular font-semibold text-ink">{val(it.value)}</TD>
                {items.some(i => i.sub !== undefined && i.sub !== null) && <TD align="end" className="tabular">{it.sub === null || it.sub === undefined ? '—' : f.num(it.sub)}</TD>}
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
    )
  }
  const shown = items.slice(0, Math.max(3, Math.floor(bodyH / 46)))
  return <HBars ranked={w.viz === 'leaderboard'} items={shown.map(it => ({ key: it.key, label: label(it), value: it.value, display: val(it.value) }))} />
}
