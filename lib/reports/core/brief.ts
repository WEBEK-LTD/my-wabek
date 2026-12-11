// Morning brief (#42) and the "virtual sales manager": counts for one person,
// and up to three suggested actions for a manager, chosen by fixed rules.
// Pure — the text is translated by the caller (code + params).

export interface PersonDay {
  member_id: string
  name: string
  tasks_today: number
  tasks_overdue: number
  appointments_today: number
  hot_leads: number
  unanswered: number
  deals_overdue: number
  deals_stalled: number
  /** Goal pace (lowest of the person's running goals), null = no goal. */
  goal_pct?: number | null
  goal_expected_pct?: number | null
  goal_days_left?: number | null
}

export interface Suggestion { code: SuggestionCode; params: Record<string, string | number>; weight: number; link: string }
export type SuggestionCode =
  | 'reply_waiting' | 'reassign_unanswered' | 'clear_overdue_tasks' | 'follow_hot_leads'
  | 'unstick_deals' | 'update_overdue_deals' | 'goal_behind' | 'all_clear'

/** Team totals of a list of people. */
export function teamTotals(people: PersonDay[]): Omit<PersonDay, 'member_id' | 'name'> {
  const t = { tasks_today: 0, tasks_overdue: 0, appointments_today: 0, hot_leads: 0, unanswered: 0, deals_overdue: 0, deals_stalled: 0 }
  for (const p of people) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += p[k] || 0
  return t
}

/**
 * Rules, strongest first:
 *  1. customers waiting for a reply (one person holds most of them → reassign)
 *  2. overdue tasks (names the person with the most)
 *  3. hot leads to follow up
 *  4. deals stuck longer than usual in their stage
 *  5. deals past their expected close date
 *  6. a member far behind their goal pace
 * Unassigned conversations count for the team (member_id '').
 */
export function suggestActions(people: PersonDay[], unassignedWaiting = 0, max = 3): Suggestion[] {
  const out: Suggestion[] = []
  const team = teamTotals(people)
  const top = (k: keyof PersonDay) => [...people].sort((a, b) => Number(b[k] || 0) - Number(a[k] || 0))[0]
  const waiting = team.unanswered + unassignedWaiting
  if (waiting > 0) {
    const t = top('unanswered')
    if (t && t.unanswered >= 3 && t.unanswered / Math.max(1, waiting) >= 0.6 && people.length > 1) {
      out.push({ code: 'reassign_unanswered', params: { n: t.unanswered, name: t.name }, weight: 100 + waiting, link: '/dashboard/chat' })
    } else {
      out.push({ code: 'reply_waiting', params: { n: waiting }, weight: 90 + waiting, link: '/dashboard/chat' })
    }
  }
  if (team.tasks_overdue > 0) {
    const t = top('tasks_overdue')
    out.push({ code: 'clear_overdue_tasks', params: { n: team.tasks_overdue, name: t?.name || '', top: t?.tasks_overdue || 0 }, weight: 70 + team.tasks_overdue, link: '/dashboard/crm/tasks' })
  }
  if (team.hot_leads > 0) out.push({ code: 'follow_hot_leads', params: { n: team.hot_leads }, weight: 60 + Math.min(30, team.hot_leads), link: '/dashboard/crm/contacts' })
  if (team.deals_stalled > 0) out.push({ code: 'unstick_deals', params: { n: team.deals_stalled }, weight: 50 + team.deals_stalled, link: '/dashboard/crm/deals' })
  if (team.deals_overdue > 0) out.push({ code: 'update_overdue_deals', params: { n: team.deals_overdue }, weight: 45 + team.deals_overdue, link: '/dashboard/crm/deals' })
  const behind = people
    .filter(p => p.goal_pct !== null && p.goal_pct !== undefined && p.goal_expected_pct !== null && p.goal_expected_pct !== undefined && (p.goal_expected_pct - p.goal_pct) >= 20)
    .sort((a, b) => ((b.goal_expected_pct! - b.goal_pct!) - (a.goal_expected_pct! - a.goal_pct!)))[0]
  if (behind) out.push({ code: 'goal_behind', params: { name: behind.name, pct: Math.round(behind.goal_pct!), days: behind.goal_days_left ?? 0 }, weight: 40 + (behind.goal_expected_pct! - behind.goal_pct!), link: '/dashboard/reports/goals' })
  out.sort((a, b) => b.weight - a.weight)
  return out.length ? out.slice(0, max) : [{ code: 'all_clear', params: {}, weight: 0, link: '/dashboard/reports' }]
}

/** A deal is stalled when it has sat in its stage longer than twice the stage's usual time (at least 7 days). */
export function isStalled(daysInStage: number, stageAvgDays: number | null | undefined): boolean {
  const limit = Math.max(7, stageAvgDays ? stageAvgDays * 2 : 14)
  return daysInStage > limit
}
