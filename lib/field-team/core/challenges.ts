// Team challenges (roadmap #121) — pure scoring, ranking, badges and prizes.
// The server feeds it samples read from real data (lib/field-team/challenges.ts).

export const METRICS = ['deals_won', 'revenue', 'response_time', 'csat', 'visits', 'tasks_done'] as const
export type Metric = (typeof METRICS)[number]

interface MetricDef { better: 'higher' | 'lower'; agg: 'count' | 'sum' | 'avg'; unit: 'count' | 'money' | 'minutes' | 'score'; minSamples: number }
export const METRIC_DEFS: Record<Metric, MetricDef> = {
  deals_won: { better: 'higher', agg: 'count', unit: 'count', minSamples: 0 },
  revenue: { better: 'higher', agg: 'sum', unit: 'money', minSamples: 0 },
  response_time: { better: 'lower', agg: 'avg', unit: 'minutes', minSamples: 5 },
  csat: { better: 'higher', agg: 'avg', unit: 'score', minSamples: 3 },
  visits: { better: 'higher', agg: 'count', unit: 'count', minSamples: 0 },
  tasks_done: { better: 'higher', agg: 'count', unit: 'count', minSamples: 0 },
}
export const isMetric = (v: unknown): v is Metric => typeof v === 'string' && (METRICS as readonly string[]).includes(v)

/** One data point for one member (a won deal, a reply, a survey answer…). */
export interface Sample { member: string; value: number }

export interface Score { score: number | null; n: number; sum: number }

/** Score per member. Members without data get 0 (counts / sums) or null (averages). */
export function aggregate(metric: Metric, samples: Sample[], members: string[]): Map<string, Score> {
  const def = METRIC_DEFS[metric]
  const acc = new Map<string, { n: number; sum: number }>()
  for (const m of members) acc.set(m, { n: 0, sum: 0 })
  for (const s of samples) {
    const a = acc.get(s.member)
    if (!a || !Number.isFinite(s.value)) continue
    a.n += 1
    a.sum += def.agg === 'count' ? 1 : s.value
  }
  const out = new Map<string, Score>()
  for (const [m, a] of acc) {
    const score = def.agg === 'avg' ? (a.n ? a.sum / a.n : null) : a.sum
    out.set(m, { score: score === null ? null : round2(score), n: a.n, sum: round2(a.sum) })
  }
  return out
}

const round2 = (v: number) => Math.round(v * 100) / 100

export interface TeamDef { name: string; members: string[] }

export interface Standing {
  key: string                // member id, or "team:<name>"
  member_id: string | null
  team: string | null
  members: string[]
  score: number | null
  samples: number
  qualified: boolean         // enough samples for an average metric
  rank: number | null        // null = not ranked (not qualified)
  target_hit: boolean
  progress: number | null    // 0..1 toward the target (null without a target)
}

function qualifies(def: MetricDef, s: Score): boolean {
  return s.score !== null && s.n >= def.minSamples
}

function targetHit(def: MetricDef, score: number | null, target: number | null | undefined, qualified: boolean): boolean {
  if (target === null || target === undefined || score === null || !qualified) return false
  return def.better === 'higher' ? score >= target : score <= target
}

function progress(def: MetricDef, score: number | null, target: number | null | undefined): number | null {
  if (target === null || target === undefined || score === null) return null
  if (def.better === 'higher') return target <= 0 ? 1 : Math.max(0, Math.min(1, score / target))
  return score <= 0 ? 1 : Math.max(0, Math.min(1, target / score))
}

/**
 * Standings, best first. Ties share a rank (1, 1, 3). Unqualified rows (too
 * few samples for an average) come last without a rank. Team mode merges the
 * members' samples: counts / sums add up, averages are over all samples.
 */
export function standings(metric: Metric, samples: Sample[], opts: { members: string[]; mode: 'individual' | 'team'; teams?: TeamDef[]; target?: number | null }): Standing[] {
  const def = METRIC_DEFS[metric]
  let rows: Omit<Standing, 'rank'>[]
  if (opts.mode === 'team') {
    const teams = (opts.teams || []).filter(t => t.name && t.members.length)
    rows = teams.map(t => {
      const set = new Set(t.members)
      const s = aggregate(metric, samples.filter(x => set.has(x.member)).map(x => ({ member: '_', value: x.value })), ['_']).get('_')!
      const q = qualifies(def, s)
      return { key: `team:${t.name}`, member_id: null, team: t.name, members: t.members, score: s.score, samples: s.n, qualified: q, target_hit: targetHit(def, s.score, opts.target, q), progress: progress(def, s.score, opts.target) }
    })
  } else {
    const scores = aggregate(metric, samples, opts.members)
    rows = opts.members.map(m => {
      const s = scores.get(m)!
      const q = qualifies(def, s)
      return { key: m, member_id: m, team: null, members: [m], score: s.score, samples: s.n, qualified: q, target_hit: targetHit(def, s.score, opts.target, q), progress: progress(def, s.score, opts.target) }
    })
  }
  const dir = def.better === 'higher' ? -1 : 1
  const ranked = rows.filter(r => r.qualified).sort((a, b) => ((a.score! - b.score!) * dir) || a.key.localeCompare(b.key))
  const rest = rows.filter(r => !r.qualified).sort((a, b) => b.samples - a.samples || a.key.localeCompare(b.key))
  const out: Standing[] = []
  ranked.forEach((r, i) => {
    const prev = out[i - 1]
    const rank = prev && prev.score === r.score ? prev.rank! : i + 1
    out.push({ ...r, rank })
  })
  for (const r of rest) out.push({ ...r, rank: null })
  return out
}

/** Stable id of the current leader(s), to notify once when it changes (null = nobody scored yet). */
export function leaderKey(rows: Standing[]): string | null {
  const top = rows.filter(r => r.rank === 1 && r.samples > 0)
  return top.length ? top.map(r => r.key).sort().join(',') : null
}

export interface Prize { rank: number; text: string }

/** Prize per ranked row (ties at a prized rank all get it). */
export function prizeWinners(rows: Standing[], prizes: Prize[]): { row: Standing; prize: Prize }[] {
  const out: { row: Standing; prize: Prize }[] = []
  for (const p of prizes) {
    if (!p.text?.trim()) continue
    for (const r of rows) if (r.rank === p.rank && r.score !== null && (r.score > 0 || r.samples > 0)) out.push({ row: r, prize: p })
  }
  return out
}

export type Badge = 'champion' | 'podium' | 'target_hit' | 'team_winner'

/** Badges earned when a challenge ends (one entry per member and badge). */
export function badgesFor(rows: Standing[], mode: 'individual' | 'team'): { member: string; badge: Badge }[] {
  const out: { member: string; badge: Badge }[] = []
  const has = (r: Standing) => r.score !== null && (r.score > 0 || r.samples > 0)
  for (const r of rows) {
    if (!r.rank || !has(r)) { if (r.target_hit) for (const m of r.members) out.push({ member: m, badge: 'target_hit' }); continue }
    if (mode === 'team') {
      if (r.rank === 1) for (const m of r.members) out.push({ member: m, badge: 'team_winner' })
    } else {
      if (r.rank === 1) out.push({ member: r.key, badge: 'champion' })
      else if (r.rank <= 3) out.push({ member: r.key, badge: 'podium' })
    }
    if (r.target_hit) for (const m of r.members) out.push({ member: m, badge: 'target_hit' })
  }
  return out
}

export type Phase = 'upcoming' | 'live' | 'ended'
export function phaseOf(c: { starts_at: string; ends_at: string; status: string }, now: Date = new Date()): Phase {
  if (c.status === 'ended' || c.status === 'cancelled') return 'ended'
  const t = now.getTime()
  if (t < Date.parse(c.starts_at)) return 'upcoming'
  if (t >= Date.parse(c.ends_at)) return 'ended'
  return 'live'
}

/** Clean teams from a request body: names unique, members from `allowed`, a member in one team only. */
export function sanitizeTeams(raw: unknown, allowed: Set<string>): TeamDef[] {
  if (!Array.isArray(raw)) return []
  const used = new Set<string>()
  const names = new Set<string>()
  const out: TeamDef[] = []
  for (const t of raw.slice(0, 20)) {
    const name = typeof (t as TeamDef)?.name === 'string' ? (t as TeamDef).name.trim().slice(0, 60) : ''
    if (!name || names.has(name.toLowerCase())) continue
    const members = Array.isArray((t as TeamDef).members) ? (t as TeamDef).members.filter(m => typeof m === 'string' && allowed.has(m) && !used.has(m)) : []
    members.forEach(m => used.add(m))
    names.add(name.toLowerCase())
    out.push({ name, members })
  }
  return out
}

export function sanitizePrizes(raw: unknown): Prize[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  const out: Prize[] = []
  for (const p of raw.slice(0, 10)) {
    const rank = Number((p as Prize)?.rank)
    const text = typeof (p as Prize)?.text === 'string' ? (p as Prize).text.trim().slice(0, 200) : ''
    if (!Number.isInteger(rank) || rank < 1 || rank > 10 || !text || seen.has(rank)) continue
    seen.add(rank)
    out.push({ rank, text })
  }
  return out.sort((a, b) => a.rank - b.rank)
}

// ── Response time ────────────────────────────────────────────────────────────

export interface Msg { contact: string; direction: 'inbound' | 'outbound'; at: string; sentBy: string | null }

/**
 * Minutes between a customer's first unanswered message and the first human
 * reply after it, per conversation (messages sorted by contact then time).
 * Replies without a sender (bots, campaigns, automations) do not count and do
 * not close the wait. Gaps above `capMin` (overnight, weekends) are capped.
 */
export function replyTimes(msgs: Msg[], capMin = 24 * 60): Sample[] {
  const out: Sample[] = []
  const byContact = new Map<string, Msg[]>()
  for (const m of msgs) { const l = byContact.get(m.contact); if (l) l.push(m); else byContact.set(m.contact, [m]) }
  for (const list of byContact.values()) {
    list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    let waitingSince: number | null = null
    for (const m of list) {
      if (m.direction === 'inbound') { if (waitingSince === null) waitingSince = Date.parse(m.at); continue }
      if (!m.sentBy || waitingSince === null) continue
      const min = Math.max(0, (Date.parse(m.at) - waitingSince) / 60_000)
      out.push({ member: m.sentBy, value: Math.min(min, capMin) })
      waitingSince = null
    }
  }
  return out
}
