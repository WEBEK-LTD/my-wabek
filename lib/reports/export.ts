// CSV / XLSX export of the sales report (#39). Server-only.
import type { SalesReport } from './data'
import { toCsv, csvCell, type Col, type Row } from './core/bi'
import { ignoredFilters, type MetricKey } from './core/widgets'

export const EXPORT_SECTIONS = ['summary', 'series', 'pipeline', 'forecast', 'lost_reasons', 'funnel', 'velocity', 'by_source', 'by_owner', 'by_product', 'agents'] as const
export type ExportSection = (typeof EXPORT_SECTIONS)[number]
export const BASIC_SECTIONS: ExportSection[] = ['summary', 'series', 'pipeline', 'forecast', 'lost_reasons']

const c = (name: string, type: Col['type'] = 'string'): Col => ({ name, type, label: name })

interface Table { title: string; cols: Col[]; rows: Row[] }

const FILTER_NAMES = { pipeline_id: 'pipeline', owner_id: 'owner', source: 'source' } as const
/** Adds a column that names the chosen filters a figure does not follow, when there are any. */
function noted(r: SalesReport, t: Table, metricOf: (row: Row) => MetricKey, which = ''): Table {
  const names = t.rows.map(row => ignoredFilters(metricOf(row), r.filters).map(k => FILTER_NAMES[k]).join(', '))
  if (!names.some(Boolean)) return t
  return { ...t, cols: [...t.cols, c('not_filtered_by')], rows: t.rows.map((row, i) => ({ ...row, not_filtered_by: names[i] && names[i] + which })) }
}

/** Rows of one section (null when the report has no such section). */
export function sectionTable(r: SalesReport, s: ExportSection): Table | null {
  const cur = r.currency
  switch (s) {
    case 'summary': return noted(r, {
      title: 'Summary', cols: [c('metric'), c('value', 'number'), c('previous', 'number'), c('change_pct', 'number'), c('currency')],
      rows: Object.entries(r.kpis).map(([k, v]) => ({ metric: k, value: v.value, previous: v.prev, change_pct: v.change, currency: ['revenue', 'avg_deal', 'pipeline_value', 'weighted_forecast', 'orders_revenue'].includes(k) ? cur : '' })),
    }, row => row.metric as MetricKey)
    case 'series': return {
      title: 'Revenue by period', cols: [c('period', 'date'), c('revenue', 'number'), c('deals_won', 'number'), c('deals_created', 'number'), c('currency')],
      rows: r.series.map(x => ({ period: x.bucket, revenue: x.value, deals_won: x.won, deals_created: x.created, currency: cur })),
    }
    case 'pipeline': return {
      title: 'Pipeline', cols: [c('stage'), c('open_deals', 'number'), c('value', 'number'), c('weighted_value', 'number'), c('currency')],
      rows: r.pipeline.by_stage.map(x => ({ stage: x.name, open_deals: x.count, value: x.value, weighted_value: x.weighted, currency: cur })),
    }
    case 'forecast': return {
      title: 'Forecast', cols: [c('expected_close'), c('deals', 'number'), c('value', 'number'), c('weighted_value', 'number'), c('currency')],
      rows: r.pipeline.forecast.map(x => ({ expected_close: x.month, deals: x.count, value: x.value, weighted_value: x.weighted, currency: cur })),
    }
    case 'lost_reasons': return {
      title: 'Lost reasons', cols: [c('reason'), c('deals', 'number'), c('value', 'number'), c('currency')],
      rows: r.win.lost_reasons.map(x => ({ reason: x.reason || '(none)', deals: x.count, value: x.value, currency: cur })),
    }
    case 'funnel': return r.funnel ? {
      title: 'Stage conversion', cols: [c('stage'), c('reached', 'number'), c('conversion_pct', 'number'), c('pipeline')],
      rows: [...r.funnel.steps.map(x => ({ stage: x.name, reached: x.reached, conversion_pct: x.conversion })), { stage: 'Won', reached: r.funnel.won, conversion_pct: r.funnel.win_conversion }]
        .map(x => ({ ...x, pipeline: r.options.pipelines.find(p => p.id === r.funnel!.pipeline_id)?.name || '' })),
    } : null
    case 'velocity': return r.velocity ? {
      title: 'Stage velocity', cols: [c('stage'), c('avg_days', 'number'), c('median_days', 'number'), c('stage_exits', 'number'), c('open_now', 'number'), c('open_avg_age_days', 'number')],
      rows: r.velocity.map(x => ({ stage: x.name, avg_days: x.avg_days, median_days: x.median_days, stage_exits: x.samples, open_now: x.open_now, open_avg_age_days: x.open_avg_age_days })),
    } : null
    case 'by_source': return r.by_source ? {
      title: 'Revenue by source', cols: [c('source'), c('deals_won', 'number'), c('revenue', 'number'), c('currency')],
      rows: r.by_source.map(x => ({ source: x.key, deals_won: x.count, revenue: x.value, currency: cur })),
    } : null
    case 'by_owner': return r.by_owner ? {
      title: 'Revenue by owner', cols: [c('owner'), c('deals_won', 'number'), c('revenue', 'number'), c('currency')],
      rows: r.by_owner.map(x => ({ owner: x.name || '(unassigned)', deals_won: x.count, revenue: x.value, currency: cur })),
    } : null
    case 'by_product': return r.by_product ? noted(r, {
      title: 'Revenue by product', cols: [c('product'), c('quantity', 'number'), c('revenue', 'number'), c('currency')],
      rows: r.by_product.map(x => ({ product: x.name, quantity: x.quantity, revenue: x.value, currency: cur })),
    }, () => 'revenue_by_product') : null
    case 'agents': return r.agents ? noted(r, {
      title: 'Agents', cols: [c('member'), c('messages_sent', 'number'), c('conversations', 'number'), c('avg_response_min', 'number'), c('median_response_min', 'number'), c('deals_won', 'number'), c('revenue', 'number'), c('csat_avg', 'number'), c('csat_pct', 'number'), c('currency')],
      rows: r.agents.map(x => ({ member: x.name, messages_sent: x.messages_sent, conversations: x.conversations, avg_response_min: x.avg_response_min, median_response_min: x.median_response_min, deals_won: x.deals_won, revenue: x.revenue, csat_avg: x.csat_avg, csat_pct: x.csat_pct, currency: cur })),
    }, () => 'conversations', ' (messages, conversations, response, csat)') : null
  }
}

export function sectionCsv(r: SalesReport, s: ExportSection): string | null {
  const t = sectionTable(r, s)
  return t ? '﻿' + toCsv(t.cols, t.rows) : null
}

/** Workbook: a sheet per available section, plus a header with the period. */
export async function reportXlsx(r: SalesReport, sections: readonly ExportSection[]): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'WABEK'
  wb.created = new Date()
  for (const s of sections) {
    const t = sectionTable(r, s)
    if (!t) continue
    const ws = wb.addWorksheet(t.title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 3 }] })
    ws.addRow([`${t.title} · ${r.range.from} → ${r.range.to}${r.compare ? ` (vs ${r.compare.from} → ${r.compare.to})` : ''} · ${r.currency}`]).font = { bold: true }
    ws.addRow([])
    const head = ws.addRow(t.cols.map(col => col.name))
    head.font = { bold: true }
    for (const row of t.rows) {
      // Text cells are formula-escaped like the CSV.
      ws.addRow(t.cols.map(col => {
        const v = row[col.name]
        return typeof v === 'string' ? csvCell(v).replace(/^"|"$/g, '').replace(/""/g, '"') : v ?? null
      }))
    }
    t.cols.forEach((col, i) => { ws.getColumn(i + 1).width = col.type === 'number' ? 14 : 24 })
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}
