// Scheduled delivery of the weekly report (#41) and the morning brief (#42).
// Called every 15 minutes by netlify/functions/reports-runner.mts through
// POST /api/reports/run-jobs. Each subscription is delivered at most once per
// period (report_subscriptions.last_period_key); channels are logged in
// report_deliveries.
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { renderEmail } from '@/lib/email-templates'
import { appBaseUrl } from '@/lib/email'
import { teamAudience } from '@/lib/team-recipients'
import { recordAccessById } from '@/lib/governance/scope'
import { dueNow, weeklyPeriod } from './core/schedule'
import { teamTotals } from './core/brief'
import { accountTz, getSettings, moneyFor, reportsAccess, selectAll, type DB, type ReportSettings } from './server'
import { weeklySummary, weeklyValues, weeklyWhatsApp, type WeeklySummary } from './weekly'
import { teamDay, type TeamDay } from './today'
import { asLang, fmtNum, suggestionText, tr, type Lang } from './texts'
import { logDelivery, sendBell, sendMail, sendPush, sendWhatsApp, type Channel, type ChannelResult } from './send'
import { failureText } from './core/failures'

export interface SubRow {
  id: string; user_id: string; member_id: string; kind: 'weekly' | 'brief'; enabled: boolean; channels: string[]
  day_of_week: number; hour: number; timezone: string | null; language: string | null; phone: string | null
  last_period_key: string | null
}

interface PersonInfo { id: string; name: string; email: string | null; language: string | null; is_active: boolean | null }

const BUDGET_MS = 20000

export async function runReportJobs(now = new Date()): Promise<{ checked: number; sent: number; skipped: number; errors: number }> {
  const db = supabaseAdmin()
  const out = { checked: 0, sent: 0, skipped: 0, errors: 0 }
  const started = Date.now()
  // Those who waited longest come first, so that a run that ends early does not always leave out the same accounts.
  const all = await selectAll<SubRow>(db.from('report_subscriptions').select('*').eq('enabled', true).order('last_sent_at', { nullsFirst: true }).order('id'), 100000)
    .catch(e => { console.error('[reports] subscriptions:', (e as Error)?.message); return [] as SubRow[] })
  const byOwner = new Map<string, SubRow[]>()
  for (const s of all) { const a = byOwner.get(s.user_id); if (a) a.push(s); else byOwner.set(s.user_id, [s]) }

  for (const [ownerId, subs] of Array.from(byOwner.entries())) {
    if (Date.now() - started > BUDGET_MS) break
    try {
      const zone = subs.some(s => !s.timezone) ? await accountTz(db, ownerId) : undefined
      const due = subs.map(s => ({ s, d: dueNow(s, now, zone) })).filter(x => x.d.due)
      out.checked += subs.length
      if (!due.length) continue
      const tz = zone || await accountTz(db, ownerId)
      const suspended = await isAccountSuspended(ownerId)
      const access = await reportsAccess(ownerId)
      const settings = await getSettings(db, ownerId)
      const memberIds = due.map(x => x.s.member_id).filter(id => id !== ownerId)
      const audience = memberIds.length ? await teamAudience(ownerId, 'reports', null, memberIds) : null
      const activeAny = memberIds.length ? await teamAudience(ownerId, null, null, memberIds) : null
      const { data: persons } = await db.from('users').select('id, name, email, language, is_active').in('id', due.map(x => x.s.member_id))
      const personOf = new Map(((persons || []) as PersonInfo[]).map(p => [p.id, p]))
      const cache: { weekly?: Map<string, WeeklySummary>; day?: TeamDay } = {}

      for (const { s, d } of due) {
        if (Date.now() - started > BUDGET_MS) break
        const person = personOf.get(s.member_id)
        const isOwner = s.member_id === ownerId
        const allowed = s.kind === 'weekly' ? access.weekly && (isOwner || !!audience?.allowed.has(s.member_id)) : access.brief && (isOwner || !!activeAny?.active.has(s.member_id))
        if (!person || person.is_active === false || suspended || !allowed) {
          await db.from('report_subscriptions').update({ last_period_key: d.periodKey, last_error: 'not_allowed', updated_at: new Date().toISOString() }).eq('id', s.id)
          out.skipped++
          continue
        }
        const lang = asLang(s.language || person.language)
        // Taken before the first channel sends: a run that is cut off after that must not send a second one.
        const take = async () => {
          const { data } = await db.from('report_subscriptions').update({ last_period_key: d.periodKey, updated_at: new Date().toISOString() })
            .eq('id', s.id).or(`last_period_key.is.null,last_period_key.neq.${d.periodKey}`).select('id')
          return !!data?.length
        }
        let results: Partial<Record<Channel, ChannelResult>>
        if (s.kind === 'weekly') {
          cache.weekly ||= new Map()
          const period = weeklyPeriod(d.localDay)
          // One summary for everybody with full access; a limited person gets their own.
          const records = await recordAccessById(ownerId, s.member_id)
          const key = `${period.from}${records.limited ? s.member_id : ''}`
          if (!cache.weekly.has(key)) cache.weekly.set(key, await weeklySummary(db, ownerId, period, now, records))
          if (!(await take())) continue
          results = await deliverWeekly(db, ownerId, s, person, lang, settings, cache.weekly.get(key)!, d.periodKey)
        } else {
          if (!cache.day) {
            const money = await moneyFor(db, ownerId, settings)
            cache.day = await teamDay(db, ownerId, settings, tz, money, now)
          }
          const manager = isOwner || (await isAdmin(db, ownerId, s.member_id))
          if (!(await take())) continue
          results = await deliverBrief(db, ownerId, s, person, lang, settings, cache.day, manager, d.periodKey)
        }
        const got = Object.values(results).map(r => r!.status)
        await db.from('report_subscriptions').update({
          ...(got.includes('sent') ? { last_sent_at: new Date().toISOString() } : {}), last_error: failureText(results), updated_at: new Date().toISOString(),
        }).eq('id', s.id)
        if (got.includes('failed')) out.errors++
        else if (got.includes('sent')) out.sent++
        else out.skipped++
      }
    } catch (e) {
      out.errors++
      console.error('[reports] owner run failed:', ownerId, (e as Error)?.message)
    }
  }
  return out
}

async function isAdmin(db: DB, ownerId: string, memberId: string): Promise<boolean> {
  const { data } = await db.from('team_members').select('role').eq('owner_id', ownerId).eq('user_id', memberId).maybeSingle()
  return data?.role === 'admin'
}

const want = (s: SubRow, c: Channel) => (s.channels || []).includes(c)

export async function deliverWeekly(db: DB, ownerId: string, s: SubRow, person: PersonInfo, lang: Lang, settings: ReportSettings, sum: WeeklySummary, periodKey: string): Promise<Partial<Record<Channel, ChannelResult>>> {
  const v = weeklyValues(sum, lang)
  const link = '/dashboard/reports'
  const url = `${appBaseUrl()}${link}`
  const out: Partial<Record<Channel, ChannelResult>> = {}
  const summary = { ...sum }
  if (want(s, 'in_app')) out.in_app = await sendBell({ personId: s.member_id, code: 'reports_weekly', params: { period: v.period, leads: v.leads, won: v.won, revenue: v.revenue }, title: `Weekly report: ${v.period}`, body: `${v.leads} new leads · ${v.won} deals won · ${v.revenue}`, link })
  if (want(s, 'push')) out.push = await sendPush({ ownerId, personId: s.member_id, kind: 'weekly_report', vars: { period: v.period, leads: v.leads, won: v.won, revenue: v.revenue } })
  if (want(s, 'email')) {
    const mail = await renderEmail('weekly_report', lang, {
      name: person.name || '', period: v.period, new_leads: v.leads, deals_won: v.won, revenue: v.revenue, response_time: v.response, top_agent: v.top,
      issues: v.issues.length ? v.issues.map(x => `• ${x}`).join('\n') : '', url,
    })
    out.email = await sendMail({ to: person.email, subject: mail.subject, html: mail.html, text: mail.text })
  }
  if (want(s, 'whatsapp')) {
    out.whatsapp = await sendWhatsApp({
      db, ownerId, instanceId: settings.instance_id, phone: s.phone || '', text: weeklyWhatsApp(sum, lang, url),
      template: { name: settings.weekly_template_name, lang: settings.weekly_template_lang, params: [v.period, v.leads, v.won, v.revenue, v.response, v.top] },
    })
  }
  for (const [c, r] of Object.entries(out)) await logDelivery(db, { user_id: ownerId, member_id: s.member_id, kind: 'weekly', period_key: periodKey, channel: c as Channel, status: r!.status, error: r!.error, summary })
  return out
}

export async function deliverBrief(db: DB, ownerId: string, s: SubRow, person: PersonInfo, lang: Lang, settings: ReportSettings, day: TeamDay, manager: boolean, periodKey: string): Promise<Partial<Record<Channel, ChannelResult>>> {
  const me = day.people.find(p => p.member_id === s.member_id)
  const team = teamTotals(day.people)
  const src = manager ? { ...team, unanswered: team.unanswered + day.unassigned_waiting } : me || { tasks_today: 0, tasks_overdue: 0, appointments_today: 0, hot_leads: 0, unanswered: 0, deals_overdue: 0, deals_stalled: 0 }
  const vars = {
    name: person.name || '', tasks: fmtNum(src.tasks_today + src.tasks_overdue, lang), overdue: fmtNum(src.tasks_overdue, lang),
    appointments: fmtNum(src.appointments_today, lang), hot: fmtNum(src.hot_leads, lang), unanswered: fmtNum(src.unanswered, lang),
  }
  const actions = manager ? day.suggestions.map(x => suggestionText(x, lang)) : []
  const link = '/dashboard/my-day'
  const url = `${appBaseUrl()}${link}`
  const out: Partial<Record<Channel, ChannelResult>> = {}
  if (want(s, 'in_app')) {
    out.in_app = manager
      ? await sendBell({ personId: s.member_id, code: 'reports_team_brief', params: { tasks: vars.tasks, unanswered: vars.unanswered, actions: actions.join(' · ') }, title: `Team brief: ${vars.tasks} tasks, ${vars.unanswered} customers waiting`, body: actions.join(' · '), link })
      : await sendBell({ personId: s.member_id, code: 'reports_brief', params: vars, title: `Your day: ${vars.tasks} tasks, ${vars.appointments} appointments`, body: `${vars.overdue} overdue · ${vars.hot} hot leads · ${vars.unanswered} waiting for a reply`, link })
  }
  if (want(s, 'push')) out.push = await sendPush({ ownerId, personId: s.member_id, kind: 'morning_brief', vars })
  if (want(s, 'whatsapp')) {
    const text = tr(lang, 'wa_brief', { ...vars, actions: actions.length ? tr(lang, 'wa_brief_actions', { list: actions.map((a, i) => `${i + 1}. ${a}`).join('\n') }) : '', url })
    out.whatsapp = await sendWhatsApp({
      db, ownerId, instanceId: settings.instance_id, phone: s.phone || '', text,
      template: { name: settings.brief_template_name, lang: settings.brief_template_lang, params: [vars.name, vars.tasks, vars.overdue, vars.appointments, vars.hot, vars.unanswered] },
    })
  }
  for (const [c, r] of Object.entries(out)) await logDelivery(db, { user_id: ownerId, member_id: s.member_id, kind: 'brief', period_key: periodKey, channel: c as Channel, status: r!.status, error: r!.error, summary: { ...src, actions } })
  return out
}
