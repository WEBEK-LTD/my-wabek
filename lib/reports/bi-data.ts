// Rows of the BI datasets (#104). Server-only; built on the sales report.
import { buildSalesReport, loadDeals, loadStages } from './data'
import { dealProbability, sourceKey } from './core/sales'
import { localDay, rangeBounds, type DayRange } from './core/dates'
import type { DatasetKey, Row } from './core/bi'
import { accountTz, getSettings, moneyFor, people, type DB } from './server'
import { toNumber } from '@/lib/commerce/money'
import type { RecordAccess } from '@/lib/governance/scope'

export async function datasetRows(db: DB, ownerId: string, key: DatasetKey, range: DayRange, access: RecordAccess): Promise<{ rows: Row[]; currency: string; timezone: string }> {
  const settings = await getSettings(db, ownerId)
  const [tz, money] = await Promise.all([accountTz(db, ownerId), moneyFor(db, ownerId, settings)])
  const cur = money.currency
  if (key === 'deals') {
    const { fromIso, toIso } = rangeBounds(range, tz)
    const [deals, st, team] = await Promise.all([loadDeals(db, ownerId, fromIso, {}, access), loadStages(db, ownerId), people(db, ownerId)])
    const stage = new Map(st.stages.map(s => [s.id, s]))
    const pipe = new Map(st.pipelines.map(p => [p.id, p.name]))
    const name = new Map(team.map(p => [p.id, p.name]))
    const inR = (iso: string | null) => !!iso && iso >= fromIso && iso < toIso
    const rows = deals.filter(d => inR(d.created_at) || inR(d.closed_at)).map(d => ({
      id: d.id, title: d.title || '', pipeline: pipe.get(d.pipeline_id) || '', stage: stage.get(d.stage_id)?.name || '',
      status: d.status, value: toNumber(d.value), currency: d.currency, value_report: money.conv(toNumber(d.value), d.currency),
      probability: dealProbability(d, stage), source: sourceKey(d.source, null), owner: d.owner_member_id ? name.get(d.owner_member_id) || '' : '',
      lost_reason: d.lost_reason || '', created_at: d.created_at, closed_at: d.closed_at, expected_close_date: d.expected_close_date,
    }))
    return { rows, currency: cur, timezone: tz }
  }
  const r = await buildSalesReport(db, ownerId, { range, compare: 'none', granularity: 'day', filters: {}, advanced: key !== 'pipeline' && key !== 'revenue_daily' && key !== 'lost_reasons', settings, access })
  const pipeOf = new Map(r.options.pipelines.map(p => [p.id, p.name]))
  if (key === 'revenue_daily') return { rows: r.series.map(s => ({ date: s.bucket, revenue: s.value, deals_won: s.won, deals_created: s.created, currency: cur })), currency: cur, timezone: tz }
  if (key === 'lost_reasons') return { rows: r.win.lost_reasons.map(x => ({ reason: x.reason, deals: x.count, value: x.value, currency: cur })), currency: cur, timezone: tz }
  const st = await loadStages(db, ownerId)
  const stagePipe = new Map(st.stages.map(s => [s.id, pipeOf.get(s.pipeline_id) || '']))
  if (key === 'pipeline') return { rows: r.pipeline.by_stage.map(s => ({ pipeline: stagePipe.get(s.stage_id) || '', stage: s.name, position: s.position, deals: s.count, value: s.value, weighted_value: s.weighted, currency: cur })), currency: cur, timezone: tz }
  if (key === 'stage_velocity') return { rows: (r.velocity || []).map(v => ({ pipeline: stagePipe.get(v.stage_id) || '', stage: v.name, avg_days: v.avg_days, median_days: v.median_days, samples: v.samples, open_now: v.open_now })), currency: cur, timezone: tz }
  return { rows: (r.agents || []).map(a => ({ member: a.name, messages_sent: a.messages_sent, conversations: a.conversations, avg_response_min: a.avg_response_min, deals_won: a.deals_won, revenue: a.revenue, csat_pct: a.csat_pct, currency: cur })), currency: cur, timezone: tz }
}

export { localDay }
