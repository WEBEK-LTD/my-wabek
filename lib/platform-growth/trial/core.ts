// 14-day full-plan trial (#129) — pure rules, no imports (unit tested in
// tests/platform-growth/trial.test.ts).

export interface TrialSettings {
  enabled: boolean
  /** Trial length in days (1–60). */
  days: number
  /** Plan granted during the trial; null = the most expensive active paid plan. */
  plan_id: string | null
}

export const DEFAULT_TRIAL_SETTINGS: TrialSettings = { enabled: false, days: 14, plan_id: null }
export const TRIAL_SETTING_KEY = 'platform_trial'
export const MIN_TRIAL_DAYS = 1
export const MAX_TRIAL_DAYS = 60

export type ResellerTrialMode = 'inherit' | 'on' | 'off'
export const RESELLER_TRIAL_MODES: readonly ResellerTrialMode[] = ['inherit', 'on', 'off']

export function sanitizeTrialSettings(raw: unknown, base: TrialSettings = DEFAULT_TRIAL_SETTINGS): TrialSettings {
  let r: Record<string, unknown> = {}
  if (typeof raw === 'string') { try { r = JSON.parse(raw) || {} } catch { r = {} } }
  else if (raw && typeof raw === 'object') r = raw as Record<string, unknown>
  const days = r.days === undefined ? base.days : Math.round(Number(r.days))
  const planId = r.plan_id === undefined ? base.plan_id : (typeof r.plan_id === 'string' && /^[0-9a-f-]{36}$/i.test(r.plan_id) ? r.plan_id : null)
  return {
    enabled: r.enabled === undefined ? base.enabled : r.enabled === true,
    days: Number.isFinite(days) ? Math.min(MAX_TRIAL_DAYS, Math.max(MIN_TRIAL_DAYS, days)) : base.days,
    plan_id: planId,
  }
}

export interface EligibilityInput {
  settings: TrialSettings
  /** A platform_trials row exists for the account (any status). */
  hadTrial: boolean
  /** The account has (or had) any subscription row — Stripe, Apple or gift. */
  hadSubscription: boolean
  /** users.plan_expires_at is set (e.g. a reseller invite already granted a trial plan). */
  planExpiresAt: string | null
  /** The account's plan is Free (or none). */
  onFreePlan: boolean
  /** users.referred_by (signed up through a reseller invite). */
  referredByReseller: boolean
  /** That reseller's choice; null = no row (inherit). */
  resellerMode: ResellerTrialMode | null
  /** A paid plan to grant exists. */
  hasTrialPlan: boolean
}

export type IneligibleReason =
  | 'disabled' | 'already_trialed' | 'had_subscription' | 'has_plan_expiry' | 'not_free' | 'reseller_off' | 'no_plan'

/**
 * Whether a new account gets the full-plan trial. The admin switch is the
 * master: when the platform trial is off nobody gets it. A reseller decides for
 * the customers who sign up through their invite: 'off' = no trial; 'inherit'
 * / 'on' = the platform trial. Never twice, never after a paid / store /
 * reseller-invite plan (no double trial).
 */
export function trialEligibility(i: EligibilityInput): { ok: true } | { ok: false; reason: IneligibleReason } {
  if (!i.settings.enabled) return { ok: false, reason: 'disabled' }
  if (i.hadTrial) return { ok: false, reason: 'already_trialed' }
  if (i.hadSubscription) return { ok: false, reason: 'had_subscription' }
  if (i.planExpiresAt) return { ok: false, reason: 'has_plan_expiry' }
  if (!i.onFreePlan) return { ok: false, reason: 'not_free' }
  if (i.referredByReseller && i.resellerMode === 'off') return { ok: false, reason: 'reseller_off' }
  if (!i.hasTrialPlan) return { ok: false, reason: 'no_plan' }
  return { ok: true }
}

/** The plan granted by the trial: the configured one when it is an active paid plan, else the most expensive active paid plan. */
export function pickTrialPlan<P extends { id: string; price_monthly?: unknown; is_active?: unknown; name?: unknown }>(plans: P[], configuredId: string | null): P | null {
  const paid = plans.filter(p => p.is_active !== false && Number(p.price_monthly) > 0 && !/^free$/i.test(String(p.name || '')))
  if (configuredId) {
    const chosen = paid.find(p => p.id === configuredId)
    if (chosen) return chosen
  }
  return paid.sort((a, b) => Number(b.price_monthly) - Number(a.price_monthly))[0] || null
}

const DAY_MS = 86400000

export type TrialReminder = 'day10' | 'day13'

/**
 * Reminder due now. For the default 14-day trial: day 10 (4 days left) and
 * day 13 (1 day left); other lengths keep the same distance to the end. A
 * reminder whose moment fell before the trial started is skipped; when two are
 * due only the later one is sent (and both are marked).
 */
export function dueTrialReminders(p: { startedAt: number; endsAt: number; now: number; sent: readonly string[] }): { send: TrialReminder | null; mark: TrialReminder[] } {
  if (p.now >= p.endsAt) return { send: null, mark: [] }
  const points: { key: TrialReminder; at: number }[] = [
    { key: 'day10', at: p.endsAt - 4 * DAY_MS },
    { key: 'day13', at: p.endsAt - 1 * DAY_MS },
  ]
  const due = points.filter(x => x.at > p.startedAt && x.at <= p.now && !p.sent.includes(x.key))
  if (!due.length) return { send: null, mark: [] }
  return { send: due[due.length - 1].key, mark: due.map(d => d.key) }
}

/** Whole days left, rounded up (0 when over). */
export function daysLeft(endsAt: number, now: number): number {
  return Math.max(0, Math.ceil((endsAt - now) / DAY_MS))
}

export type TrialOutcome = 'converted' | 'expired' | 'active'

/**
 * What happened to an active trial: a live subscription or another paid plan
 * = converted; past the end (or the plan already removed by the expiry cron)
 * = expired; otherwise still active.
 */
export function trialOutcome(p: {
  trialPlanId: string | null; userPlanId: string | null; userPlanIsFree: boolean; hasLiveSubscription: boolean; endsAt: number; now: number
}): TrialOutcome {
  if (p.hasLiveSubscription) return 'converted'
  if (p.userPlanId && !p.userPlanIsFree && p.userPlanId !== p.trialPlanId) return 'converted'
  if (p.now >= p.endsAt) return 'expired'
  if (!p.userPlanId || p.userPlanIsFree) return 'expired'
  return 'active'
}

// ── Over-limit read-only after the downgrade ────────────────────────────────

/** Records whose plan limit applies after the trial (kind → plan column). */
export const LIMITED_KINDS = {
  contacts: 'max_contacts',
  instances: 'max_instances',
  chatbot_flows: 'max_chatbot_flows',
  quick_replies: 'max_quick_replies',
  segments: 'max_segments',
  links: 'max_links',
} as const
export type LimitedKind = keyof typeof LIMITED_KINDS

/**
 * Effective cap from a plan column, like lib/middleware checkPlanLimit:
 * negative / missing = unlimited (null); 0 = unlimited unless
 * PLAN_LIMIT_ZERO=none (then 0 = none allowed).
 */
export function effectiveCap(raw: unknown, zeroMeansNone: boolean): number | null {
  if (raw === undefined || raw === null || raw === '') return null
  const n = parseInt(String(raw), 10)
  if (!Number.isFinite(n) || n < 0) return null
  if (n === 0) return zeroMeansNone ? 0 : null
  return n
}

/**
 * A record is editable when it is among the `cap` OLDEST records of its kind
 * (created_at, then id); newer ones are read-only. `rank` = how many records
 * of the kind are older than it.
 */
export function isReadOnlyRank(rank: number, cap: number | null): boolean {
  if (cap === null) return false
  return rank >= cap
}

/** Ids of the read-only records of one kind (records in any order). */
export function readOnlyIds<R extends { id: string; created_at: string }>(records: R[], cap: number | null): string[] {
  if (cap === null) return []
  const sorted = [...records].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return sorted.slice(cap).map(r => r.id)
}

/** How many records are read-only for a count and cap. */
export function readOnlyCount(total: number, cap: number | null): number {
  if (cap === null) return 0
  return Math.max(0, total - cap)
}

/** Body keys a read-only record still accepts (compliance: opt-out / block). */
export function onlyAllowedKeys(body: unknown, allowed: readonly string[]): boolean {
  if (!body || typeof body !== 'object') return false
  const keys = Object.keys(body as Record<string, unknown>)
  return keys.length > 0 && keys.every(k => allowed.includes(k))
}
