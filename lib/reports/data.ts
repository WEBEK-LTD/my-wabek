// Sales report builder (#39): loads the account's rows and runs the pure maths
// of ./core. Server-only. Sections that need allow_advanced_reports are only
// computed (and only queried) when `advanced` is true.
import {
  addDays, autoGranularity, bucketsFor, compareRange, localDay, pctChange, rangeBounds,
  type CompareMode, type DayRange, type Granularity,
} from './core/dates'
import {
  pipelineSummary, revenueBy, revenueSeries, round2, sourceKey, stageFunnel, stageVelocity, winSummary,
  type DealRow, type StageChange, type StageRow, type Funnel, type PipelineSummary, type StageVelocity, type WinSummary,
} from './core/sales'
import { csatBy, type AgentStats, type SurveyRow } from './core/agents'
import { defaultPipeline } from './core/widgets'
import { accountTz, check, moneyFor, people, selectAll, soft, type DB, type Person, type ReportSettings, getSettings } from './server'
import { toNumber, toBase } from '@/lib/commerce/money'
import { applyAccess, branchContact, FULL_ACCESS, inScope, type RecordAccess } from '@/lib/governance/scope'

export interface Filters { pipeline_id?: string | null; owner_id?: string | null; source?: string | null }

export interface Kpi { value: number | null; prev: number | null; change: number | null }
export interface SalesReport {
  range: DayRange; compare: DayRange | null; compare_mode: CompareMode; filters: Filters
  granularity: Granularity; timezone: string; currency: string; unconverted: number
  advanced: boolean
  kpis: {
    revenue: Kpi; deals_won: Kpi; new_deals: Kpi; win_rate: Kpi; avg_deal: Kpi; sales_cycle: Kpi
    pipeline_value: Kpi; weighted_forecast: Kpi; orders_revenue: Kpi; open_tasks: Kpi; overdue_tasks: Kpi
  }
  series: { bucket: string; value: number; won: number; created: number }[]
  prev_series: { bucket: string; value: number; won: number; created: number }[] | null
  pipeline: PipelineSummary
  win: WinSummary
  funnel: Funnel | null
  velocity: StageVelocity[] | null
  by_source: { key: string; count: number; value: number }[] | null
  by_owner: { key: string; name: string; count: number; value: number }[] | null
  by_product: { key: string; name: string; quantity: number; value: number }[] | null
  agents: AgentRow[] | null
  /** unanswered = null for one member: a message nobody answered belongs to nobody. */
  team_response: { avg_response_min: number | null; median_response_min: number | null; answered: number; unanswered: number | null } | null
  csat: { csat_avg: number | null; csat_pct: number | null; answers: number } | null
  options: { pipelines: { id: string; name: string; currency: string; is_default: boolean }[]; members: { id: string; name: string }[]; sources: string[] }
  stage_names: Record<string, string>
}
export interface AgentRow {
  member_id: string; name: string; messages_sent: number; conversations: number; replies: number
  avg_response_min: number | null; median_response_min: number | null
  deals_won: number; revenue: number; csat_avg: number | null; csat_pct: number | null; csat_answers: number
}

const kpi = (value: number | null, prev: number | null | undefined, compare: boolean): Kpi =>
  ({ value, prev: compare ? (prev ?? null) : null, change: compare && value !== null ? pctChange(value, prev ?? null) : null })

const DEAL_COLS = 'id, title, pipeline_id, stage_id, value, currency, probability, status, lost_reason, source, owner_member_id, contact_id, created_at, closed_at, stage_changed_at, expected_close_date'

/** Deals that matter for [sinceIso, …): every open deal + those created or closed since. */
export async function loadDeals(db: DB, ownerId: string, sinceIso: string, access: RecordAccess = FULL_ACCESS): Promise<DealRow[]> {
  const rows = await selectAll<DealRow>(applyAccess(db.from('crm_deals').select(DEAL_COLS).eq('user_id', ownerId)
    .or(`status.eq.open,created_at.gte.${sinceIso},closed_at.gte.${sinceIso}`), access, 'deal').order('created_at').order('id'), 50000)
  return rows.map(d => ({ ...d, value: toNumber(d.value) }))
}

export async function loadStages(db: DB, ownerId: string): Promise<{ stages: StageRow[]; pipelines: { id: string; name: string; currency: string; is_default: boolean }[] }> {
  const [st, pl] = await Promise.all([
    db.from('crm_stages').select('id, pipeline_id, name, position, probability, color').eq('user_id', ownerId),
    db.from('crm_pipelines').select('id, name, currency, is_default, position').eq('user_id', ownerId).order('position'),
  ])
  return { stages: soft(st as { data: StageRow[] | null; error: unknown }, []), pipelines: soft(pl as { data: { id: string; name: string; currency: string; is_default: boolean }[] | null; error: unknown }, []) }
}

/** stage_changed activities of the given deals. */
export async function loadStageChanges(db: DB, ownerId: string, dealIds: string[]): Promise<StageChange[]> {
  const out: StageChange[] = []
  for (let i = 0; i < dealIds.length && i < 20000; i += 300) {
    const rows = await selectAll<StageChange>(db.from('crm_deal_activities').select('deal_id, created_at, data')
      .eq('user_id', ownerId).eq('type', 'stage_changed').in('deal_id', dealIds.slice(i, i + 300)).order('created_at').order('id'), 20000)
    out.push(...rows)
  }
  return out
}

/** First-touch channel per contact (crm-qw attribution), for deals created as 'manual'. */
async function firstTouch(db: DB, ownerId: string, contactIds: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>()
  for (let i = 0; i < contactIds.length && i < 20000; i += 300) {
    const rows = soft(await db.from('crm_attributions').select('contact_id, kind, source_type, channel')
      .eq('user_id', ownerId).eq('first_touch', true).in('contact_id', contactIds.slice(i, i + 300)), [] as { contact_id: string; kind: string; source_type: string | null; channel: string | null }[])
    for (const r of rows) {
      const ch = r.kind === 'wa_link' ? `link:${r.channel || 'other'}` : r.source_type === 'post' ? 'ctwa_post' : 'ctwa_ad'
      m.set(r.contact_id, ch)
    }
  }
  return m
}

async function ordersRevenue(db: DB, ownerId: string, fromIso: string, toIso: string, commerceBase: string, conv: (a: number, c: string) => number | null, withProducts: boolean, access: RecordAccess): Promise<{ total: number; byProduct: Map<string, { name: string; quantity: number; value: number }> }> {
  const orders = await selectAll<{ id: string; status: string; currency: string; base_currency: string; exchange_rate: number; total: number; subtotal: number }>(
    applyAccess(db.from('commerce_orders').select('id, status, currency, base_currency, exchange_rate, total, subtotal').eq('user_id', ownerId)
      .gte('created_at', fromIso).lt('created_at', toIso).order('created_at').order('id'), access, 'order'), 30000)
  let total = 0
  const ok = orders.filter(o => o.status !== 'cancelled' && o.status !== 'returned' && o.status !== 'new')
  const factor = new Map<string, number>()
  for (const o of ok) {
    // Stored rate at order time → commerce base → report currency.
    const rate = toNumber(o.exchange_rate)
    const inBase = o.base_currency === commerceBase && rate > 0 ? toBase(toNumber(o.total), rate, commerceBase) : null
    const v = inBase !== null ? conv(inBase, commerceBase) : conv(toNumber(o.total), o.currency)
    if (v === null) continue
    total += v
    const sub = toNumber(o.subtotal)
    if (sub > 0) factor.set(o.id, v / sub)
  }
  const byProduct = new Map<string, { name: string; quantity: number; value: number }>()
  if (withProducts) {
    const ids = Array.from(factor.keys())
    for (let i = 0; i < ids.length; i += 300) {
      const items = await selectAll<{ order_id: string; product_id: string | null; name: string; quantity: number; line_total: number }>(
        db.from('commerce_order_items').select('order_id, product_id, name, quantity, line_total').in('order_id', ids.slice(i, i + 300)).order('order_id').order('id'))
      for (const it of items) {
        const k = it.product_id || `name:${it.name}`
        const p = byProduct.get(k) || { name: it.name, quantity: 0, value: 0 }
        p.quantity += Number(it.quantity) || 0
        p.value += toNumber(it.line_total) * (factor.get(it.order_id) || 0)
        byProduct.set(k, p)
      }
    }
  }
  return { total: round2(total), byProduct }
}

/**
 * Replies and response times of the range per person and for the team, counted by the database
 * (migration 572). A limited person gets the conversations with the customers they or their
 * teams wrote to, in their branches.
 */
async function replyStats(db: DB, ownerId: string, fromIso: string, toIso: string, access: RecordAccess): Promise<{ agents: AgentStats[]; team: NonNullable<SalesReport['team_response']> }> {
  type Stat = { member_id: string | null; messages_sent: number; conversations: number; replies: number; avg_minutes: number | null; median_minutes: number | null; unanswered: number | null }
  const rows = (check(await db.rpc('report_reply_stats', {
    p_user: ownerId, p_from: fromIso, p_to: toIso, p_members: access.scope.mode === 'all' ? null : access.scope.memberIds, p_branches: access.branches,
  })) || []) as Stat[]
  const agents = rows.filter(r => r.member_id).map(r => ({
    member_id: r.member_id!, messages_sent: Number(r.messages_sent), conversations: Number(r.conversations), replies: Number(r.replies),
    avg_response_min: r.avg_minutes, median_response_min: r.median_minutes,
  }))
  const all = rows.find(r => !r.member_id)
  return { agents, team: { avg_response_min: all?.avg_minutes ?? null, median_response_min: all?.median_minutes ?? null, answered: Number(all?.replies || 0), unanswered: Number(all?.unanswered || 0) } }
}

async function taskCounts(db: DB, ownerId: string, f: Filters, access: RecordAccess): Promise<{ open: number; overdue: number }> {
  const open = () => applyAccess(db.from('crm_tasks').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('status', 'open'), access, 'task')
  let q1 = open()
  let q2 = open().lt('due_at', new Date().toISOString())
  if (f.owner_id) { q1 = q1.eq('assignee_id', f.owner_id); q2 = q2.eq('assignee_id', f.owner_id) }
  const [a, b] = await Promise.all([q1, q2])
  return { open: a.error ? 0 : a.count || 0, overdue: b.error ? 0 : b.count || 0 }
}

/** `access`: the records of the person who reads the report (default: the whole account). */
export interface BuildOpts { range: DayRange; compare: CompareMode; granularity?: Granularity | null; filters: Filters; advanced: boolean; settings?: ReportSettings; access?: RecordAccess }

export async function buildSalesReport(db: DB, ownerId: string, o: BuildOpts): Promise<SalesReport> {
  const settings = o.settings || await getSettings(db, ownerId)
  const access = o.access || FULL_ACCESS
  const [tz, money, st, team] = await Promise.all([accountTz(db, ownerId), moneyFor(db, ownerId, settings), loadStages(db, ownerId), people(db, ownerId)])
  const cmp = compareRange(o.range, o.compare)
  const cur = rangeBounds(o.range, tz)
  const prev = cmp ? rangeBounds(cmp, tz) : null
  const g = o.granularity || autoGranularity(o.range)
  const since = prev && prev.fromIso < cur.fromIso ? prev.fromIso : cur.fromIso

  // The filters apply after loading: the source select has to offer every source, not only those of the current choice.
  const all = await loadDeals(db, ownerId, since, access)
  // A deal's source is deal.source, else the contact's first touch.
  const needTouch = o.advanced || !!o.filters.source
  const touches = needTouch ? await firstTouch(db, ownerId, Array.from(new Set(all.filter(d => d.contact_id && (!d.source || d.source === 'manual')).map(d => d.contact_id!)))) : new Map<string, string>()
  const srcOf = (d: DealRow) => sourceKey(d.source, d.contact_id ? touches.get(d.contact_id) : null)
  const { pipeline_id: pipelineId, owner_id: memberId, source } = o.filters
  const deals = all.filter(d => (!pipelineId || d.pipeline_id === pipelineId) && (!memberId || d.owner_member_id === memberId) && (!source || srcOf(d) === source))

  const conv = money.conv
  const dayOf = (iso: string) => localDay(iso, tz)
  const visibleStages = pipelineId ? st.stages.filter(s => s.pipeline_id === pipelineId) : st.stages

  const win = winSummary(deals, conv, cur.fromIso, cur.toIso)
  const winPrev = prev ? winSummary(deals, conv, prev.fromIso, prev.toIso) : null
  const series = revenueSeries(deals, conv, o.range, g, dayOf, cur.fromIso, cur.toIso)
  const prevSeries = cmp && prev ? revenueSeries(deals, conv, cmp, g, dayOf, prev.fromIso, prev.toIso) : null
  const created = deals.filter(d => d.created_at >= cur.fromIso && d.created_at < cur.toIso).length
  const createdPrev = prev ? deals.filter(d => d.created_at >= prev.fromIso && d.created_at < prev.toIso).length : null
  const pipeline = pipelineSummary(deals, visibleStages, conv, localDay(Date.now(), tz))

  const commerceBase = money.base
  const [orders, ordersPrev, tasks] = await Promise.all([
    ordersRevenue(db, ownerId, cur.fromIso, cur.toIso, commerceBase, conv, o.advanced, access),
    prev ? ordersRevenue(db, ownerId, prev.fromIso, prev.toIso, commerceBase, conv, false, access) : Promise.resolve(null),
    taskCounts(db, ownerId, o.filters, access),
  ])

  const nameOf = new Map(team.map(p => [p.id, p.name]))
  const isCompare = !!cmp
  const report: SalesReport = {
    range: o.range, compare: cmp, compare_mode: o.compare, filters: o.filters, granularity: g, timezone: tz, currency: money.currency,
    unconverted: win.unconverted + pipeline.unconverted, advanced: o.advanced,
    kpis: {
      revenue: kpi(win.won_value, winPrev?.won_value, isCompare),
      deals_won: kpi(win.won, winPrev?.won, isCompare),
      new_deals: kpi(created, createdPrev, isCompare),
      win_rate: kpi(win.win_rate, winPrev?.win_rate, isCompare),
      avg_deal: kpi(win.avg_deal, winPrev?.avg_deal, isCompare),
      sales_cycle: kpi(win.avg_cycle_days, winPrev?.avg_cycle_days, isCompare),
      pipeline_value: kpi(pipeline.open_value, null, false),
      weighted_forecast: kpi(pipeline.weighted_value, null, false),
      orders_revenue: kpi(orders.total, ordersPrev?.total, isCompare),
      open_tasks: kpi(tasks.open, null, false),
      overdue_tasks: kpi(tasks.overdue, null, false),
    },
    series, prev_series: prevSeries, pipeline, win,
    funnel: null, velocity: null, by_source: null, by_owner: null, by_product: null, agents: null, team_response: null, csat: null,
    options: {
      pipelines: st.pipelines.map(p => ({ id: p.id, name: p.name, currency: p.currency, is_default: p.is_default })),
      members: team.filter(p => p.active).map(p => ({ id: p.id, name: p.name })),
      sources: [],
    },
    stage_names: Object.fromEntries(st.stages.map(s => [s.id, s.name])),
  }

  if (!o.advanced) return report

  const changes = await loadStageChanges(db, ownerId, deals.map(d => d.id))
  const pid = pipelineId || defaultPipeline(st.pipelines)?.id
  report.funnel = pid ? stageFunnel(pid, deals, st.stages, changes, cur.fromIso, cur.toIso) : null
  report.velocity = stageVelocity(deals, visibleStages, changes, cur.fromIso, cur.toIso, Date.now())
  report.by_source = revenueBy(deals, conv, cur.fromIso, cur.toIso, srcOf)
  report.options.sources = Array.from(new Set(all.map(srcOf))).sort()
  report.by_owner = revenueBy(deals, conv, cur.fromIso, cur.toIso, d => d.owner_member_id)
    .map(b => ({ ...b, name: b.key ? nameOf.get(b.key) || '—' : '' }))
  report.by_product = Array.from(orders.byProduct.entries()).map(([key, p]) => ({ key, name: p.name, quantity: p.quantity, value: round2(p.value) }))
    .sort((a, b) => b.value - a.value).slice(0, 50)

  const [a, surveys] = await Promise.all([
    replyStats(db, ownerId, cur.fromIso, cur.toIso, access),
    selectAll<SurveyRow>(applyAccess(db.from('helpdesk_surveys').select(branchContact('kind, score, agent_id, status', access)).eq('user_id', ownerId).gte('sent_at', cur.fromIso).lt('sent_at', cur.toIso).order('sent_at').order('id'), access, 'survey'), 20000),
  ])
  const cs = csatBy(surveys)
  const wonBy = new Map((report.by_owner || []).map(b => [b.key, b]))
  const ids = memberId ? new Set([memberId])
    : new Set<string>([...a.agents.map(x => x.member_id), ...Array.from(wonBy.keys()).filter(Boolean), ...team.filter(p => p.active).map(p => p.id)])
  report.agents = Array.from(ids).filter(id => inScope(access, id) && (nameOf.has(id) || a.agents.some(x => x.member_id === id))).map(id => {
    const s = a.agents.find(x => x.member_id === id)
    const w = wonBy.get(id)
    const c = cs.get(id)
    return {
      member_id: id, name: nameOf.get(id) || '—',
      messages_sent: s?.messages_sent || 0, conversations: s?.conversations || 0, replies: s?.replies || 0,
      avg_response_min: s?.avg_response_min ?? null, median_response_min: s?.median_response_min ?? null,
      deals_won: w?.count || 0, revenue: w?.value || 0,
      csat_avg: c?.csat_avg ?? null, csat_pct: c?.csat_pct ?? null, csat_answers: c?.answers || 0,
    }
  }).sort((x, y) => y.revenue - x.revenue || y.conversations - x.conversations)
  const mine = a.agents.find(x => x.member_id === memberId)
  report.team_response = memberId
    ? { avg_response_min: mine?.avg_response_min ?? null, median_response_min: mine?.median_response_min ?? null, answered: mine?.replies ?? 0, unanswered: null }
    : a.team
  report.csat = cs.get(memberId || '*') || { csat_avg: null, csat_pct: null, answers: 0 }
  return report
}

/** Bucket labels helper for exports. */
export const seriesBuckets = (r: DayRange, g: Granularity) => bucketsFor(r, g)
export { addDays }
export type { Person }
