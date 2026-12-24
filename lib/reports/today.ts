// "Today" counts for the morning brief (#42): per person and for the team.
// Server-only; a few bulk queries for the whole account, then split by person.
import { addDays, localDay, rangeBounds } from './core/dates'
import { isStalled, suggestActions, type PersonDay, type Suggestion } from './core/brief'
import { goalProgress } from './core/goals'
import { goalActuals, goalMoney, loadGoals } from './goals-server'
import { check, people, selectAll, type DB, type Money, type Person, type ReportSettings } from './server'

const OPEN_APPT = ['pending_payment', 'pending', 'confirmed']

export interface TeamDay {
  day: string
  people: (PersonDay & { role: Person['role'] })[]
  unassigned_waiting: number
  suggestions: Suggestion[]
}

/**
 * Counts for every active person of the account on `day` (local) in `tz`.
 * `only` limits the work to one person (an agent's own brief).
 */
export async function teamDay(db: DB, ownerId: string, s: ReportSettings, tz: string, money: Pick<Money, 'currency' | 'conv' | 'to'>, now = new Date(), only?: string): Promise<TeamDay> {
  const day = localDay(now, tz)
  const { fromIso, toIso } = rangeBounds({ from: day, to: day }, tz)
  const active = (await people(db, ownerId)).filter(p => p.active)
  const team = active.filter(p => !only || p.id === only)
  const ids = team.map(p => p.id)
  const blank = (p: Person): PersonDay & { role: Person['role'] } => ({
    member_id: p.id, name: p.name, role: p.role, tasks_today: 0, tasks_overdue: 0, appointments_today: 0, hot_leads: 0, unanswered: 0, deals_overdue: 0, deals_stalled: 0,
    goal_pct: null, goal_expected_pct: null, goal_days_left: null,
  })
  const map = new Map(team.map(p => [p.id, blank(p)]))
  if (!ids.length) return { day, people: [], unassigned_waiting: 0, suggestions: [] }

  const since = new Date(now.getTime() - 7 * 86400000).toISOString(), before = new Date(now.getTime() - s.unanswered_after_min * 60000).toISOString()
  const [tasks, staff, appts, hot, deals, waiting] = await Promise.all([
    selectAll<{ assignee_id: string | null; created_by: string | null; due_at: string | null }>(
      db.from('crm_tasks').select('assignee_id, created_by, due_at').eq('user_id', ownerId).eq('status', 'open').lt('due_at', toIso).order('id'), 20000),
    selectAll<{ id: string; member_user_id: string | null }>(db.from('appointment_staff').select('id, member_user_id').eq('user_id', ownerId).order('id'), 2000),
    selectAll<{ staff_id: string | null }>(db.from('appointments').select('staff_id').eq('user_id', ownerId)
      .in('status', OPEN_APPT).gte('starts_at', fromIso).lt('starts_at', toIso).order('id'), 5000),
    selectAll<{ owner_id: string | null }>(db.from('contacts').select('owner_id').eq('user_id', ownerId).gte('lead_score', s.hot_lead_score)
      .neq('lifecycle_stage', 'customer').in('owner_id', ids).order('id'), 20000),
    selectAll<{ owner_member_id: string | null; expected_close_date: string | null; stage_changed_at: string | null }>(
      db.from('crm_deals').select('owner_member_id, expected_close_date, stage_changed_at').eq('user_id', ownerId).eq('status', 'open').order('id'), 50000),
    // Open conversations whose last message, of the last 7 days, is from the customer and older than the waiting time (migration 572).
    db.rpc('conversations_waiting', { p_owner: ownerId, p_since: since, p_before: before }).then(r => (check(r) || []) as { assigned_to: string | null; waiting: number }[]),
  ])

  for (const t of tasks) {
    const p = map.get(t.assignee_id || t.created_by || ownerId)
    if (!p || !t.due_at) continue
    if (t.due_at < fromIso) p.tasks_overdue++
    else p.tasks_today++
  }
  // Staff linked to a team member count for that person; the rest (no link, no staff, the member left) for the owner.
  const memberOf = new Map(staff.map(x => [x.id, x.member_user_id]))
  for (const a of appts) {
    const member = memberOf.get(a.staff_id || '')
    const p = map.get(active.some(x => x.id === member) ? member! : ownerId)
    if (p) p.appointments_today++
  }
  for (const c of hot) { const p = map.get(c.owner_id || ''); if (p) p.hot_leads++ }
  for (const d of deals) {
    const p = map.get(d.owner_member_id || ownerId)
    if (!p) continue
    if (d.expected_close_date && d.expected_close_date < day) p.deals_overdue++
    const days = d.stage_changed_at ? (now.getTime() - Date.parse(d.stage_changed_at)) / 86400000 : 0
    if (isStalled(days, null)) p.deals_stalled++
  }

  // Nobody answers a conversation that is given to a person who left or is suspended: it waits like one without a name.
  let unassigned = 0
  for (const w of waiting) {
    const p = map.get(w.assigned_to || '')
    if (p) p.unanswered = Number(w.waiting)
    else if (!active.some(x => x.id === w.assigned_to)) unassigned += Number(w.waiting)
  }

  // Goal pace (the person's running member goals; the weakest one).
  const goals = (await loadGoals(db, ownerId)).filter(g => g.scope === 'member' && g.member_id && map.has(g.member_id) && g.period_start <= day && g.period_end >= day)
  if (goals.length) {
    const actual = await goalActuals(db, ownerId, goals, tz, money)
    for (const g of goals) {
      const p = map.get(g.member_id!)!
      const pr = goalProgress(actual.get(g.id) || 0, goalMoney(g, money).target, g.period_start, g.period_end, day)
      const gap = pr.expected_pct - pr.pct
      if (p.goal_pct === null || p.goal_pct === undefined || gap > (p.goal_expected_pct! - p.goal_pct)) {
        p.goal_pct = pr.pct; p.goal_expected_pct = pr.expected_pct; p.goal_days_left = pr.days_left
      }
    }
  }

  const list = Array.from(map.values())
  return { day, people: list, unassigned_waiting: only ? 0 : unassigned, suggestions: only ? [] : suggestActions(list, unassigned) }
}

export { addDays }
