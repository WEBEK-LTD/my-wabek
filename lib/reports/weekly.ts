// Weekly report (#41): the numbers of one week and the "needs attention" list.
import { buildSalesReport } from './data'
import { rangeBounds } from './core/dates'
import { teamDay } from './today'
import { accountTz, getSettings, moneyFor, type DB } from './server'
import { fmtMinutes, fmtMoney, fmtNum, fmtPeriod, tr, type Lang } from './texts'
import { applyAccess, FULL_ACCESS, inScope, type RecordAccess } from '@/lib/governance/scope'

export interface WeeklySummary {
  from: string; to: string; currency: string
  new_leads: number; new_deals: number; deals_won: number; revenue: number
  avg_response_min: number | null
  top_agent: { id: string; name: string; revenue: number; conversations: number } | null
  issues: { unanswered: number; overdue_tasks: number; overdue_deals: number; stalled_deals: number }
}

/** `access`: the records of the person it is for (default: the whole account). */
export async function weeklySummary(db: DB, ownerId: string, range: { from: string; to: string }, now = new Date(), access: RecordAccess = FULL_ACCESS): Promise<WeeklySummary> {
  const settings = await getSettings(db, ownerId)
  const [tz, money] = await Promise.all([accountTz(db, ownerId), moneyFor(db, ownerId, settings)])
  const r = await buildSalesReport(db, ownerId, { range, compare: 'none', filters: {}, advanced: true, settings, access })
  const { fromIso, toIso } = rangeBounds(range, tz)
  const leads = await applyAccess(db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).gte('created_at', fromIso).lt('created_at', toIso), access, 'contact')
  const top = [...(r.agents || [])].sort((a, b) => b.revenue - a.revenue || b.deals_won - a.deals_won || b.conversations - a.conversations)
    .find(a => a.revenue > 0 || a.conversations > 0) || null
  const today = await teamDay(db, ownerId, settings, tz, money.conv, now)
  const sum = (k: 'unanswered' | 'tasks_overdue' | 'deals_overdue' | 'deals_stalled') => today.people.filter(p => inScope(access, p.member_id)).reduce((s, p) => s + (p[k] || 0), 0)
  return {
    from: range.from, to: range.to, currency: r.currency,
    new_leads: leads.error ? 0 : leads.count || 0,
    new_deals: r.kpis.new_deals.value || 0,
    deals_won: r.kpis.deals_won.value || 0,
    revenue: r.kpis.revenue.value || 0,
    avg_response_min: r.team_response?.avg_response_min ?? null,
    top_agent: top ? { id: top.member_id, name: top.name, revenue: top.revenue, conversations: top.conversations } : null,
    issues: { unanswered: sum('unanswered') + today.unassigned_waiting, overdue_tasks: sum('tasks_overdue'), overdue_deals: sum('deals_overdue'), stalled_deals: sum('deals_stalled') },
  }
}

export function issueLines(s: WeeklySummary, lang: Lang): string[] {
  const out: string[] = []
  if (s.issues.unanswered) out.push(tr(lang, 'issue_unanswered', { n: fmtNum(s.issues.unanswered, lang) }))
  if (s.issues.overdue_tasks) out.push(tr(lang, 'issue_overdue_tasks', { n: fmtNum(s.issues.overdue_tasks, lang) }))
  if (s.issues.overdue_deals) out.push(tr(lang, 'issue_overdue_deals', { n: fmtNum(s.issues.overdue_deals, lang) }))
  if (s.issues.stalled_deals) out.push(tr(lang, 'issue_stalled_deals', { n: fmtNum(s.issues.stalled_deals, lang) }))
  return out
}

/** Values shared by the email, WhatsApp and push versions. */
export function weeklyValues(s: WeeklySummary, lang: Lang) {
  return {
    period: fmtPeriod(s.from, s.to, lang),
    leads: fmtNum(s.new_leads, lang),
    won: fmtNum(s.deals_won, lang),
    revenue: fmtMoney(s.revenue, s.currency, lang),
    response: fmtMinutes(s.avg_response_min, lang),
    top: s.top_agent?.name || tr(lang, 'none'),
    issues: issueLines(s, lang),
  }
}

export function weeklyWhatsApp(s: WeeklySummary, lang: Lang, url: string): string {
  const v = weeklyValues(s, lang)
  const issues = v.issues.length ? tr(lang, 'wa_weekly_issues', { list: v.issues.map(x => `• ${x}`).join('\n') }) : ''
  return tr(lang, 'wa_weekly', { ...v, issues, url })
}
