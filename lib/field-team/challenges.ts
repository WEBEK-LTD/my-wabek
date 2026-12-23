// Team challenges and rewards (roadmap #121) — server side. Scores come from
// real data only:
//   deals_won      crm_deals won in the period (owner_member_id; none = account owner)
//   revenue        value of those deals (in the challenge currency)
//   tasks_done     crm_tasks completed in the period (completed_by, else assignee)
//   csat           helpdesk_surveys CSAT answers in the period (agent_id)
//   visits         field_visits finished in the period (rep_id)
//   response_time  minutes to the first reply a person typed (field_reply_times(), migration 567)
// deals_won / revenue are read from crm/reports (lib/reports/member-metrics.ts,
// the definitions sales goals use) through adapters.reportsMetricSamples().
import { isCurrencyCode } from '../currencies'
import { insertCodedNotification, type NotificationCode } from '@/lib/notification-codes'
import { translate } from '@/lib/i18n-local'
import codeTexts from '@/locales/dashboard/notification-codes'
import { sendMobilePush } from '@/lib/mobile-push'
import { accountTz } from '@/lib/reports/server'
import { safeTz } from '@/lib/reports/core/dates'
import { endDay } from '@/lib/notification-text'
import { reportsMetricSamples } from './adapters'
import {
  METRIC_DEFS, badgesFor, doubleTeamName, isMetric, leaderKey, phaseOf, prizeWinners, sanitizePrizes, sanitizeTeams, standings,
  type Metric, type Prize, type Sample, type Standing, type TeamDef,
} from './core/challenges'
import { accountPeople, badRequest, check, str, type DB, type Person } from './server'

export interface ChallengeRow {
  id: string; user_id: string; name: string; description: string | null; metric: Metric; mode: 'individual' | 'team'
  starts_at: string; ends_at: string; target: number | null; currency: string | null; participants: string[]; teams: TeamDef[]
  prizes: Prize[]; status: 'draft' | 'active' | 'ended' | 'cancelled'; notify: boolean; leader_key: string | null
  results: { rows: Standing[]; computed_at: string } | null; computed_at: string | null; ended_at: string | null
  created_by: string | null; created_at: string; updated_at: string
}

export function parseChallengeInput(b: Record<string, unknown>, people: Person[], partial: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const has = (k: string) => b[k] !== undefined
  const ids = new Set(people.map(p => p.id))
  if (!partial || has('name')) { const n = str(b.name, 120); if (!n) throw badRequest('invalid_name', 'Name is required', 'name'); out.name = n }
  if (has('description')) out.description = str(b.description, 1000)
  if (!partial || has('metric')) { if (!isMetric(b.metric)) throw badRequest('invalid_metric', 'Choose a metric', 'metric'); out.metric = b.metric }
  if (!partial || has('mode')) out.mode = b.mode === 'team' ? 'team' : 'individual'
  if (!partial || has('starts_at')) { const t = Date.parse(String(b.starts_at)); if (Number.isNaN(t)) throw badRequest('invalid_dates', 'Choose the start', 'starts_at'); out.starts_at = new Date(t).toISOString() }
  if (!partial || has('ends_at')) { const t = Date.parse(String(b.ends_at)); if (Number.isNaN(t)) throw badRequest('invalid_dates', 'Choose the end', 'ends_at'); out.ends_at = new Date(t).toISOString() }
  if (out.starts_at && out.ends_at && Date.parse(out.ends_at as string) <= Date.parse(out.starts_at as string)) throw badRequest('invalid_dates', 'The end must be after the start', 'ends_at')
  if (out.starts_at && out.ends_at && Date.parse(out.ends_at as string) - Date.parse(out.starts_at as string) > 366 * 86400_000) throw badRequest('invalid_dates', 'A challenge can last up to one year', 'ends_at')
  if (has('target')) { const n = b.target === null || b.target === '' ? null : Number(b.target); if (n !== null && !(Number.isFinite(n) && n >= 0)) throw badRequest('invalid_target', 'Invalid target', 'target'); out.target = n }
  if (has('currency')) {
    const code = typeof b.currency === 'string' ? b.currency.trim().toUpperCase() : ''
    if (code && !isCurrencyCode(code)) throw badRequest('invalid_currency', 'Choose a currency', 'currency')
    out.currency = code || null
  }
  // Sums of different currencies mean nothing.
  if (out.metric === 'revenue' && !out.currency) throw badRequest('invalid_currency', 'Choose the currency of the revenue', 'currency')
  if (has('participants')) out.participants = Array.isArray(b.participants) ? Array.from(new Set(b.participants.filter((x): x is string => typeof x === 'string' && ids.has(x)))) : []
  if (has('teams')) {
    const double = doubleTeamName(b.teams)
    if (double) throw badRequest('duplicate_team', `Two teams are called "${double}"`, 'teams')
    out.teams = sanitizeTeams(b.teams, ids)
  }
  if (has('prizes')) out.prizes = sanitizePrizes(b.prizes)
  if (has('notify')) out.notify = b.notify !== false
  if ((out.mode ?? b.mode) === 'team' && has('teams') && (out.teams as TeamDef[]).filter(t => t.members.length).length < 2) throw badRequest('invalid_teams', 'Add at least two teams with members', 'teams')
  return out
}

/** Members taking part: the chosen ones, else everyone (owner + active members). */
export function membersOf(c: Pick<ChallengeRow, 'participants' | 'mode' | 'teams'>, people: Person[]): string[] {
  if (c.mode === 'team') return Array.from(new Set(c.teams.flatMap(t => t.members)))
  return c.participants.length ? c.participants.filter(id => people.some(p => p.id === id)) : people.map(p => p.id)
}

/** Data points for a metric in [from, to). */
export async function metricSamples(db: DB, ownerId: string, metric: Metric, from: string, to: string, members: string[], currency: string | null): Promise<Sample[]> {
  const shared = await reportsMetricSamples(db, { ownerId, metric, from, to, members, currency })
  if (shared) return shared
  const out: Sample[] = []
  const page = async <T,>(build: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: unknown }>, max = 20000): Promise<T[]> => {
    const all: T[] = []
    for (let a = 0; a < max; a += 1000) {
      const r = await build(a, a + 999)
      if (r.error) check(r)
      all.push(...(r.data || []))
      if (!r.data || r.data.length < 1000) break
    }
    return all
  }
  if (metric === 'deals_won' || metric === 'revenue') {
    const rows = await page<{ owner_member_id: string | null; value: number; currency: string }>((a, b) => {
      let q = db.from('crm_deals').select('owner_member_id, value, currency').eq('user_id', ownerId).eq('status', 'won').gte('closed_at', from).lt('closed_at', to)
      if (metric === 'revenue' && currency) q = q.eq('currency', currency)
      return q.order('id').range(a, b)
    })
    for (const r of rows) out.push({ member: r.owner_member_id || ownerId, value: metric === 'revenue' ? Number(r.value) || 0 : 1 })
  } else if (metric === 'tasks_done') {
    const rows = await page<{ completed_by: string | null; assignee_id: string | null }>((a, b) => db.from('crm_tasks').select('completed_by, assignee_id')
      .eq('user_id', ownerId).eq('status', 'done').gte('completed_at', from).lt('completed_at', to).order('id').range(a, b))
    for (const r of rows) { const m = r.completed_by || r.assignee_id; if (m) out.push({ member: m, value: 1 }) }
  } else if (metric === 'csat') {
    const rows = await page<{ agent_id: string | null; score: number | null }>((a, b) => db.from('helpdesk_surveys').select('agent_id, score')
      .eq('user_id', ownerId).eq('kind', 'csat').eq('status', 'answered').gte('answered_at', from).lt('answered_at', to).not('agent_id', 'is', null).order('id').range(a, b))
    for (const r of rows) if (r.agent_id && typeof r.score === 'number') out.push({ member: r.agent_id, value: r.score })
  } else if (metric === 'visits') {
    const rows = await page<{ rep_id: string | null }>((a, b) => db.from('field_visits').select('rep_id')
      .eq('user_id', ownerId).eq('status', 'done').gte('completed_at', from).lt('completed_at', to).not('rep_id', 'is', null).order('id').range(a, b))
    for (const r of rows) if (r.rep_id) out.push({ member: r.rep_id, value: 1 })
  } else if (metric === 'response_time') {
    const rows = (check(await db.rpc('field_reply_times', { p_user: ownerId, p_from: from, p_to: to })) || []) as { member: string; replies: number; minutes: number }[]
    for (const r of rows) out.push({ member: r.member, value: Number(r.minutes) || 0, n: Number(r.replies) || 0 })
  }
  const allowed = new Set(members)
  return out.filter(s => allowed.has(s.member))
}

export interface Leaderboard {
  phase: 'upcoming' | 'live' | 'ended'
  rows: (Standing & { name: string; avatar_url: string | null; badges?: string[] })[]
  computed_at: string
  me: string | null
}

/** Live standings (or the frozen ones of a challenge that ended or was stopped) with names. */
export async function leaderboard(db: DB, c: ChallengeRow, people: Person[], me: string | null): Promise<Leaderboard> {
  const phase = phaseOf(c)
  let rows: Standing[]
  let computedAt = new Date().toISOString()
  if ((c.status === 'ended' || c.status === 'cancelled') && c.results) {
    rows = c.results.rows
    computedAt = c.results.computed_at
  } else {
    const members = membersOf(c, people)
    // A challenge stopped by hand counts up to that moment.
    const until = Math.min(Date.now(), Date.parse(c.ends_at), c.status === 'cancelled' && c.ended_at ? Date.parse(c.ended_at) : Infinity)
    const to = new Date(until).toISOString()
    const samples = phase === 'upcoming' || until <= Date.parse(c.starts_at) ? [] : await metricSamples(db, c.user_id, c.metric, c.starts_at, to, members, c.currency)
    rows = standings(c.metric, samples, { members, mode: c.mode, teams: c.teams, target: c.target })
  }
  const byId = new Map(people.map(p => [p.id, p]))
  return {
    phase, computed_at: computedAt, me,
    rows: rows.map(r => ({ ...r, name: r.team || byId.get(r.member_id || '')?.name || '—', avatar_url: r.member_id ? byId.get(r.member_id)?.avatar_url || null : null })),
  }
}

// ── Notifications ────────────────────────────────────────────────────────────

const PUSH_LANGS = ['en', 'ar', 'fr', 'tr'] as const

/**
 * In-app notification (coded, shown in the reader's language) + a push to the
 * member's phones. `ends_at` in params is written as a date in the reader's
 * time zone ({ends}).
 */
async function notify(db: DB, userIds: string[], code: NotificationCode, params: Record<string, string | number>, ownerId: string, link: string) {
  const ids = Array.from(new Set(userIds))
  const zones = new Map<string, string>()
  const accountZone = params.ends_at ? await accountTz(db, ownerId) : 'UTC'
  if (params.ends_at) {
    const { data } = await db.from('users').select('id, timezone').in('id', ids)
    for (const u of (data || []) as { id: string; timezone: string | null }[]) if (u.timezone && u.timezone !== 'UTC') zones.set(u.id, safeTz(u.timezone))
  }
  for (const id of ids) {
    const text = (l: string, part: 'title' | 'body') => {
      const vars: Record<string, string> = {}
      for (const [k, v] of Object.entries(params)) vars[k] = String(v)
      if (params.ends_at) vars.ends = endDay(String(params.ends_at), l, zones.get(id) || accountZone)
      return translate(codeTexts, l, `${code}_${part}` as keyof typeof codeTexts.en, vars)
    }
    const push: Record<string, string> = {}
    for (const l of PUSH_LANGS) { push[`title_${l}`] = text(l, 'title'); push[`body_${l}`] = text(l, 'body') }
    await insertCodedNotification({ userId: id, type: code === 'field_reward_pending' ? 'warning' : 'info', code, params, title: text('en', 'title'), body: text('en', 'body'), link })
    await sendMobilePush(ownerId, 'challenge', push, { challenge: String(params.id || '') }, { onlyUserId: id })
  }
}

const managersOf = (people: Person[]) => people.filter(p => p.role === 'owner' || p.role === 'admin').map(p => p.id)

/** Stop a challenge by hand: its table stays as it is now. No rewards, no badges. */
export async function stopChallenge(db: DB, c: ChallengeRow, people: Person[]): Promise<ChallengeRow> {
  const now = new Date().toISOString()
  const rows = plainRows(await leaderboard(db, c, people, null))
  return check(await db.from('team_challenges').update({ status: 'cancelled', ended_at: now, results: { rows, computed_at: now }, computed_at: now, updated_at: now }).eq('id', c.id).select('*').single()) as ChallengeRow
}

const plainRows = (lb: Leaderboard): Standing[] => lb.rows.map(({ name: _n, avatar_url: _a, ...r }) => r)
const pageOf = (c: ChallengeRow, more = '') => `/dashboard/field/challenges?id=${c.id}${more}`

/** Freeze the standings of a challenge whose end has passed: rewards, badges, notices. False: another run did it. */
async function endChallenge(db: DB, c: ChallengeRow, now: Date): Promise<boolean> {
  const people = await accountPeople(db, c.user_id)
  const lb = await leaderboard(db, { ...c, status: 'active' }, people, null)
  const rows = plainRows(lb)
  const claimed = check(await db.from('team_challenges').update({ status: 'ended', ended_at: now.toISOString(), results: { rows, computed_at: now.toISOString() }, computed_at: now.toISOString(), updated_at: now.toISOString() })
    .eq('id', c.id).eq('status', 'active').select('id')) as { id: string }[] | null
  if (!claimed?.length) return false
  const winners = prizeWinners(rows, c.prizes)
  if (winners.length) {
    const { error } = await db.from('challenge_rewards').insert(winners.map(w => ({
      user_id: c.user_id, challenge_id: c.id, member_id: w.row.member_id, team_name: w.row.team, rank: w.prize.rank, score: w.row.score, prize: w.prize.text,
    })))
    // 23505: written by an earlier run. Anything else: a later run ends the challenge again.
    if (error && error.code !== '23505') {
      await db.from('team_challenges').update({ status: 'active', ended_at: null, results: null }).eq('id', c.id)
      throw new Error(`rewards not written: ${error.message}`)
    }
  }
  const badges = badgesFor(rows, c.mode)
  if (badges.length) await db.from('member_badges').upsert(badges.map(b => ({ user_id: c.user_id, member_id: b.member, challenge_id: c.id, badge: b.badge })), { onConflict: 'challenge_id,member_id,badge', ignoreDuplicates: true })
  if (c.notify) {
    const top = lb.rows.filter(r => r.rank === 1 && r.samples > 0).map(r => r.name).join(', ') || '—'
    await notify(db, membersOf(c, people), 'field_challenge_ended', { id: c.id, name: c.name, winner: top }, c.user_id, pageOf(c))
  }
  if (winners.length) await notify(db, managersOf(people), 'field_reward_pending', { id: c.id, name: c.name, count: winners.length }, c.user_id, pageOf(c, '&tab=rewards'))
  return true
}

/** Tell the participants when someone else took the lead. */
async function announceLeader(db: DB, c: ChallengeRow, now: Date): Promise<boolean> {
  const people = await accountPeople(db, c.user_id)
  const lb = await leaderboard(db, c, people, null)
  const key = leaderKey(lb.rows)
  await db.from('team_challenges').update({ computed_at: now.toISOString(), leader_key: key }).eq('id', c.id)
  if (!key || key === c.leader_key || c.leader_key === null) return false
  const leaders = lb.rows.filter(r => r.rank === 1)
  const def = METRIC_DEFS[c.metric]
  const score = leaders[0]?.score === null || leaders[0]?.score === undefined ? '—' : def.unit === 'minutes' ? `${leaders[0].score} min` : String(leaders[0].score)
  await notify(db, membersOf(c, people), 'field_challenge_lead', { id: c.id, name: c.name, leader: leaders.map(r => r.name).join(', '), score }, c.user_id, pageOf(c))
  return true
}

/**
 * Cron: tell the team about challenges that start, finish the ones whose end
 * has passed, and announce a new leader of live ones (at most every 10 minutes
 * per challenge). A challenge that fails goes behind the others and is tried
 * again later.
 */
export async function runChallengeJobs(db: DB, now = new Date(), deadlineMs = Date.now() + 15000): Promise<{ started: number; ended: number; lead_changes: number }> {
  const out = { started: 0, ended: 0, lead_changes: 0 }
  const at = now.toISOString()
  const each = async (rows: ChallengeRow[], fn: (c: ChallengeRow) => Promise<void>) => {
    for (const c of rows) {
      if (Date.now() > deadlineMs) return
      try {
        await db.from('team_challenges').update({ job_tried_at: at }).eq('id', c.id)
        await fn(c)
      } catch (e) {
        console.error(`[field-challenges] ${c.id}:`, (e as Error)?.message)
      }
    }
  }
  const active = () => db.from('team_challenges').select('*').eq('status', 'active')
  const starting = await active().is('start_notified_at', null).lte('starts_at', at).gt('ends_at', at).order('starts_at').limit(20)
  for (const c of (check(starting) || []) as ChallengeRow[]) {
    if (Date.now() > deadlineMs) break
    const claimed = await db.from('team_challenges').update({ start_notified_at: at }).eq('id', c.id).is('start_notified_at', null).select('id')
    if (!claimed.data?.length || !c.notify) continue
    try {
      await notify(db, membersOf(c, await accountPeople(db, c.user_id)), 'field_challenge_started', { id: c.id, name: c.name, ends_at: c.ends_at }, c.user_id, pageOf(c))
      out.started++
    } catch (e) { console.error(`[field-challenges] start of ${c.id} not announced:`, (e as Error)?.message) }
  }
  const due = await active().lte('ends_at', at).order('job_tried_at', { ascending: true, nullsFirst: true }).order('ends_at').limit(20)
  await each((check(due) || []) as ChallengeRow[], async c => { if (await endChallenge(db, c, now)) out.ended++ })
  const tenMin = new Date(now.getTime() - 10 * 60_000).toISOString()
  const live = await active().eq('notify', true).lte('starts_at', at).gt('ends_at', at)
    .or(`job_tried_at.is.null,job_tried_at.lt.${tenMin}`).order('job_tried_at', { ascending: true, nullsFirst: true }).limit(10)
  await each((check(live) || []) as ChallengeRow[], async c => { if (await announceLeader(db, c, now)) out.lead_changes++ })
  return out
}

/** Manager decision on a reward; the winner is told. */
export async function decideReward(db: DB, ownerId: string, rewardId: string, approve: boolean, actorId: string, note: string | null) {
  const r = check(await db.from('challenge_rewards').update({ status: approve ? 'approved' : 'rejected', decided_by: actorId, decided_at: new Date().toISOString(), note })
    .eq('id', rewardId).eq('user_id', ownerId).eq('status', 'pending').select('*, challenge:team_challenges(id, name, mode, teams)').maybeSingle()) as
    ({ member_id: string | null; team_name: string | null; prize: string; challenge: { id: string; name: string; teams: TeamDef[] } | null } | null)
  if (!r) return null
  const to = r.member_id ? [r.member_id] : (r.challenge?.teams || []).find(t => t.name === r.team_name)?.members || []
  if (r.challenge) await notify(db, to, approve ? 'field_reward_approved' : 'field_reward_rejected', { id: r.challenge.id, name: r.challenge.name, prize: r.prize }, ownerId, `/dashboard/field/challenges?id=${r.challenge.id}`)
  return r
}
