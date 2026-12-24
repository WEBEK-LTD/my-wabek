// 14-day full-plan trial, then Free (#129) — server side.
//
//   maybeStartTrial(userId)        after sign-up (lib/platform-growth/hooks.ts)
//   runTrialJobs(db)               hourly (pages/api/platform-growth/cron.ts):
//                                  reminders, conversions, expiry
//   trialStatus(userId)            dashboard banner
//   isRecordReadOnly / readOnlyGuard / overLimitSummary
//                                  over-limit records become read-only after an
//                                  expired trial (oldest N stay editable)
//
// During the trial users.plan_id = trial plan and users.plan_expires_at = the
// end, so every existing feature / limit check applies the trial plan. No
// subscriptions row is written (it would block Stripe checkout).
import type { NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { getUserPlanOrThrow, isPlanExpired } from '@/lib/middleware'
import {
  DEFAULT_TRIAL_SETTINGS, LIMITED_KINDS, RESELLER_TRIAL_MODES, TRIAL_SETTING_KEY,
  daysLeft, dueTrialReminders, isReadOnlyRank, onlyAllowedKeys, pickTrialPlan, readOnlyCount,
  sanitizeTrialSettings, trialEligibility, trialOutcome,
  type LimitedKind, type ResellerTrialMode, type TrialSettings,
} from './core'
import { planCodeOf, planRefs } from '@/lib/plan-codes'
import { planLimitValue } from '@/lib/plan-limits'

type DB = ReturnType<typeof supabaseAdmin>
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const DAY_MS = 86400000
// Same as lib/stripe LIVE_SUB_STATUSES (not imported: keeps the edit-endpoint guards free of the Stripe SDK).
const LIVE_SUB_STATUSES = ['active', 'trialing', 'past_due'] as const

/* ── Settings ─────────────────────────────────────────────────────────────── */

/** Read fresh from system_settings (not the 60 s lib/settings cache): sign-up must see an admin change at once. */
export async function loadTrialSettings(db: DB = supabaseAdmin()): Promise<TrialSettings> {
  const { data, error } = await db.from('system_settings').select('value').eq('key', TRIAL_SETTING_KEY).maybeSingle()
  if (error) { console.error('[trial] settings read failed:', error.message); return DEFAULT_TRIAL_SETTINGS }
  return sanitizeTrialSettings((data as { value?: unknown } | null)?.value ?? {})
}

export async function saveTrialSettings(db: DB, s: TrialSettings, adminId: string): Promise<void> {
  const { error } = await db.from('system_settings').upsert(
    { key: TRIAL_SETTING_KEY, value: s, updated_at: new Date().toISOString(), updated_by: adminId },
    { onConflict: 'key' })
  if (error) throw error
}

export async function activePlans(db: DB): Promise<Row[]> {
  const { data, error } = await db.from('plans').select('id, name, price_monthly, is_active, sort_order').order('sort_order')
  if (error) throw error
  return (data || []) as Row[]
}

async function freePlanIds(db: DB): Promise<Set<string>> {
  const plans = await planRefs(db).catch(() => [])
  return new Set(plans.filter(p => planCodeOf(p) === 'free').map(p => String(p.id)))
}

/* ── Reseller choice ──────────────────────────────────────────────────────── */

export async function getResellerTrialMode(db: DB, resellerId: string): Promise<ResellerTrialMode | null> {
  const { data, error } = await db.from('platform_trial_reseller_prefs').select('mode').eq('reseller_id', resellerId).maybeSingle()
  if (error) { if (!isMissingDbObject(error)) console.error('[trial] reseller pref read failed:', error.message); return null }
  const m = (data as { mode?: string } | null)?.mode
  return (RESELLER_TRIAL_MODES as readonly string[]).includes(String(m)) ? m as ResellerTrialMode : null
}

export async function setResellerTrialMode(db: DB, resellerId: string, mode: ResellerTrialMode): Promise<void> {
  const { error } = await db.from('platform_trial_reseller_prefs').upsert({ reseller_id: resellerId, mode, updated_at: new Date().toISOString() }, { onConflict: 'reseller_id' })
  if (error) throw error
}

/* ── Start ────────────────────────────────────────────────────────────────── */

/** Grants the full-plan trial to a new account when every rule allows it. Never throws. */
export async function maybeStartTrial(userId: string): Promise<void> {
  try {
    const db = supabaseAdmin()
    const settings = await loadTrialSettings(db)
    if (!settings.enabled || !userId) return

    const [{ data: user }, trialRow, subRow, frees, plans] = await Promise.all([
      db.from('users').select('id, plan_id, plan_expires_at, referred_by').eq('id', userId).maybeSingle(),
      db.from('platform_trials').select('id').eq('user_id', userId).limit(1),
      db.from('subscriptions').select('id').eq('user_id', userId).limit(1),
      freePlanIds(db),
      activePlans(db),
    ])
    if (!user) return
    if (trialRow.error) {
      if (isMissingDbObject(trialRow.error)) warnMissingOnce('platform_trials (293)', trialRow.error)
      else console.error('[trial] trial lookup failed:', trialRow.error.message)
      return
    }
    const resellerId = (user as Row).referred_by as string | null
    const resellerMode = resellerId ? await getResellerTrialMode(db, resellerId) : null
    const plan = pickTrialPlan(plans as { id: string; price_monthly: unknown; is_active: unknown; name: unknown }[], settings.plan_id)
    const verdict = trialEligibility({
      settings,
      hadTrial: (trialRow.data || []).length > 0,
      hadSubscription: (subRow.data || []).length > 0,
      planExpiresAt: (user as Row).plan_expires_at || null,
      onFreePlan: !(user as Row).plan_id || frees.has(String((user as Row).plan_id)),
      referredByReseller: !!resellerId,
      resellerMode,
      hasTrialPlan: !!plan,
    })
    if (!verdict.ok || !plan) return

    const now = Date.now()
    const endsAt = new Date(now + settings.days * DAY_MS).toISOString()
    // The row first: its unique user_id is the "never twice" guarantee under races.
    const { error: insErr } = await db.from('platform_trials').insert({
      user_id: userId, plan_id: plan.id, source: 'signup', reseller_id: resellerId,
      status: 'active', started_at: new Date(now).toISOString(), ends_at: endsAt,
    })
    if (insErr) { if (insErr.code !== '23505') console.error('[trial] insert failed:', insErr.message); return }
    const { error: uErr } = await db.from('users').update({ plan_id: plan.id, plan_expires_at: endsAt }).eq('id', userId)
    if (uErr) {
      console.error('[trial] plan grant failed:', uErr.message)
      await db.from('platform_trials').update({ status: 'cancelled', ended_at: new Date().toISOString() }).eq('user_id', userId)
    }
  } catch (e) {
    console.error('[trial] maybeStartTrial error:', (e as Error)?.message)
  }
}

/* ── Hourly jobs ──────────────────────────────────────────────────────────── */

export interface TrialJobResult { checked: number; reminders: number; converted: number; expired: number; ended_emails: number; errors: number }

export async function runTrialJobs(db: DB = supabaseAdmin(), opts: { now?: number; limit?: number } = {}): Promise<TrialJobResult> {
  const now = opts.now ?? Date.now()
  const out: TrialJobResult = { checked: 0, reminders: 0, converted: 0, expired: 0, ended_emails: 0, errors: 0 }
  const { data: trials, error } = await db.from('platform_trials').select('*').eq('status', 'active').order('ends_at').limit(opts.limit ?? 500)
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('platform_trials (293)', error); return out }
    throw error
  }
  if (!trials?.length) return out
  // Loaded here so the edit-endpoint guards importing this module stay light.
  const { appBaseUrl } = await import('@/lib/email')
  const { getUserEmailLang, sendTemplatedEmail } = await import('@/lib/email-templates')
  const userIds = trials.map((t: Row) => t.user_id)
  const [{ data: users }, { data: subs }, frees, plans] = await Promise.all([
    db.from('users').select('id, email, name, plan_id, is_active').in('id', userIds),
    db.from('subscriptions').select('user_id, status').in('user_id', userIds),
    freePlanIds(db),
    activePlans(db),
  ])
  const userById = new Map<string, Row>((users || []).map((u: Row) => [u.id, u]))
  const live = new Set((subs || []).filter((s: Row) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status)).map((s: Row) => s.user_id))
  const planName = (id: string | null) => String(plans.find(p => p.id === id)?.name || '')
  const billingUrl = `${appBaseUrl()}/dashboard/billing`

  for (const t of trials as Row[]) {
    out.checked++
    try {
      const u = userById.get(t.user_id)
      if (!u) continue
      const endsAt = Date.parse(t.ends_at)
      const outcome = trialOutcome({
        trialPlanId: t.plan_id, userPlanId: u.plan_id || null, userPlanIsFree: !u.plan_id || frees.has(String(u.plan_id)),
        hasLiveSubscription: live.has(t.user_id), endsAt, now,
      })
      if (outcome === 'converted') {
        await db.from('platform_trials').update({ status: 'converted', converted_at: new Date(now).toISOString() }).eq('id', t.id).eq('status', 'active')
        out.converted++
        continue
      }
      if (outcome === 'expired') {
        // Same downgrade as /api/cron/expire-plans (plan removed → Free; no data deleted),
        // only while the account still holds the trial plan and has no live subscription.
        if (u.plan_id && u.plan_id === t.plan_id && !live.has(t.user_id)) {
          const { error: dErr } = await db.from('users').update({ plan_id: null, plan_expires_at: null }).eq('id', t.user_id).eq('plan_id', t.plan_id)
          if (dErr) throw dErr
        }
        const { data: claimed } = await db.from('platform_trials')
          .update({ status: 'expired', ended_at: new Date(now).toISOString(), reminders_sent: Array.from(new Set([...(t.reminders_sent || []), 'ended'])) })
          .eq('id', t.id).eq('status', 'active').select('id')
        out.expired++
        if (claimed?.length && u.email && u.is_active !== false && !(t.reminders_sent || []).includes('ended')) {
          const lang = await getUserEmailLang(t.user_id)
          if (await sendTemplatedEmail({ to: u.email, key: 'trial_ended', lang, vars: { name: u.name || '', plan: planName(t.plan_id), url: billingUrl } })) out.ended_emails++
        }
        forgetTrialCache(t.user_id)
        continue
      }
      const due = dueTrialReminders({ startedAt: Date.parse(t.started_at), endsAt, now, sent: t.reminders_sent || [] })
      if (!due.send) continue
      // Claim first (compare-and-set on the list) so two runs never email twice.
      const nextSent = Array.from(new Set([...(t.reminders_sent || []), ...due.mark]))
      const { data: claimed } = await db.from('platform_trials').update({ reminders_sent: nextSent })
        .eq('id', t.id).eq('reminders_sent', `{${(t.reminders_sent || []).join(',')}}`).select('id')
      if (!claimed?.length || !u.email || u.is_active === false) continue
      const lang = await getUserEmailLang(t.user_id)
      if (await sendTemplatedEmail({ to: u.email, key: 'trial_reminder', lang, vars: { name: u.name || '', plan: planName(t.plan_id), days_left: daysLeft(endsAt, now), url: billingUrl } })) out.reminders++
    } catch (e) {
      out.errors++
      console.error(`[trial] job for ${t.user_id} failed:`, (e as Error)?.message)
    }
  }
  return out
}

/* ── Status (banner) ──────────────────────────────────────────────────────── */

export interface TrialStatus {
  trial: { status: 'active' | 'expired'; plan_name: string; started_at: string; ends_at: string } | null
  /** Read-only records per kind after an expired trial (only kinds with > 0). */
  read_only: Partial<Record<LimitedKind, number>> | null
}

/**
 * The account has a valid plan that is not the trial's. While the trial's end
 * is still unprocessed (status 'active') the trial plan is on the account
 * itself; once it is 'expired', whatever plan is there was given afterwards —
 * also when it is the same plan the trial was for.
 */
function hasOwnPlan(user: Row, trial: Row, frees: Set<string>): boolean {
  if (!user.plan_id || frees.has(String(user.plan_id)) || isPlanExpired(user)) return false
  return trial.status === 'expired' || user.plan_id !== trial.plan_id
}

export async function trialStatus(userId: string): Promise<TrialStatus> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('platform_trials').select('status, plan_id, started_at, ends_at').eq('user_id', userId).maybeSingle()
  if (error) {
    if (isMissingDbObject(error)) return { trial: null, read_only: null }
    throw error
  }
  const row = data as Row | null
  if (!row || (row.status !== 'active' && row.status !== 'expired')) return { trial: null, read_only: null }
  const { data: plan } = await db.from('plans').select('name').eq('id', row.plan_id).maybeSingle()
  const ended = row.status === 'expired' || Date.parse(row.ends_at) <= Date.now()
  const trial = { status: ended ? 'expired' as const : 'active' as const, plan_name: String((plan as Row | null)?.name || ''), started_at: row.started_at, ends_at: row.ends_at }
  if (!ended) return { trial, read_only: null }
  // Upgraded since (a live paid plan) → nothing to show.
  const { data: u } = await db.from('users').select('plan_id, plan_expires_at, trial_ends_at').eq('id', userId).maybeSingle()
  if (u && hasOwnPlan(u as Row, row, await freePlanIds(db))) return { trial: null, read_only: null }
  return { trial, read_only: await overLimitSummary(userId) }
}

/* ── Over-limit read-only ─────────────────────────────────────────────────── */

const KIND_TABLE: Record<LimitedKind, string> = {
  contacts: 'contacts', instances: 'whatsapp_instances', chatbot_flows: 'chatbot_flows',
  quick_replies: 'quick_replies', segments: 'contact_segments', links: 'tracked_links',
}

/** null = unlimited */
const capOf = (plan: Record<string, unknown>, kind: LimitedKind): number | null => {
  const n = planLimitValue(plan, LIMITED_KINDS[kind])
  return n < 0 ? null : n
}

// Short per-account cache of "is this account a downgraded trial?" so the
// edit-endpoint guards cost one query at most per 30 s.
const downgradedCache = new Map<string, { v: boolean; exp: number }>()
export function forgetTrialCache(userId: string) { downgradedCache.delete(userId) }

/** True when the account's trial ended and it is now on Free (no valid paid plan). */
export async function isDowngradedTrial(userId: string): Promise<boolean> {
  const hit = downgradedCache.get(userId)
  if (hit && hit.exp > Date.now()) return hit.v
  let v = false
  try {
    const db = supabaseAdmin()
    const { data, error } = await db.from('platform_trials').select('status, ends_at, plan_id').eq('user_id', userId).maybeSingle()
    if (!error && data) {
      const t = data as Row
      const ended = t.status === 'expired' || (t.status === 'active' && Date.parse(t.ends_at) <= Date.now())
      if (ended) {
        const { data: u } = await db.from('users').select('plan_id, plan_expires_at, trial_ends_at').eq('id', userId).maybeSingle()
        const frees = await freePlanIds(db)
        v = !u || !hasOwnPlan(u as Row, t, frees)
      }
    }
  } catch { v = false }
  downgradedCache.set(userId, { v, exp: Date.now() + 30_000 })
  if (downgradedCache.size > 5000) downgradedCache.forEach((x, k) => { if (x.exp <= Date.now()) downgradedCache.delete(k) })
  return v
}

async function capFor(userId: string, kind: LimitedKind): Promise<number | null> {
  const plan = await getUserPlanOrThrow(userId)
  if (!plan) return null
  return capOf(plan, kind)
}

/** Whether one record is read-only (an expired trial's account, beyond its Free limit). Fails open on errors. */
export async function isRecordReadOnly(userId: string, kind: LimitedKind, id: string): Promise<boolean> {
  try {
    if (!(await isDowngradedTrial(userId))) return false
    const cap = await capFor(userId, kind)
    if (cap === null) return false
    const db = supabaseAdmin()
    const table = KIND_TABLE[kind]
    const { data: rec } = await db.from(table).select('id, created_at').eq('id', id).eq('user_id', userId).maybeSingle()
    if (!rec) return false
    const at = String((rec as Row).created_at)
    const { count, error } = await db.from(table).select('id', { count: 'exact', head: true }).eq('user_id', userId)
      .or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${id})`)
    if (error || count === null) return false
    return isReadOnlyRank(count, cap)
  } catch (e) {
    console.error('[trial] read-only check failed:', (e as Error)?.message)
    return false
  }
}

export const READ_ONLY_ERROR = {
  error: 'This record is read-only on the Free plan because it is above your plan limit. Upgrade to edit it, or delete other records.',
  code: 'over_limit_read_only',
  upgrade_required: true,
}

/**
 * One-line guard for edit endpoints: sends 403 and returns true when the record
 * is read-only. `allowKeys`: body keys still accepted on a read-only record
 * (e.g. opting a contact out). Deleting is never guarded.
 */
export async function readOnlyGuard(res: NextApiResponse, userId: string, kind: LimitedKind, id: string, opts: { body?: unknown; allowKeys?: readonly string[] } = {}): Promise<boolean> {
  if (opts.allowKeys && onlyAllowedKeys(opts.body, opts.allowKeys)) return false
  if (!(await isRecordReadOnly(userId, kind, id))) return false
  res.status(403).json({ ...READ_ONLY_ERROR, kind })
  return true
}

/** Read-only record counts per kind after an expired trial (null when nothing is read-only). */
export async function overLimitSummary(userId: string): Promise<Partial<Record<LimitedKind, number>> | null> {
  try {
    const plan = await getUserPlanOrThrow(userId)
    if (!plan) return null
    const db = supabaseAdmin()
    const out: Partial<Record<LimitedKind, number>> = {}
    await Promise.all((Object.keys(LIMITED_KINDS) as LimitedKind[]).map(async kind => {
      const cap = capOf(plan, kind)
      if (cap === null) return
      const { count, error } = await db.from(KIND_TABLE[kind]).select('id', { count: 'exact', head: true }).eq('user_id', userId)
      if (error || count === null) return
      const n = readOnlyCount(count, cap)
      if (n > 0) out[kind] = n
    }))
    return Object.keys(out).length ? out : null
  } catch (e) {
    console.error('[trial] over-limit summary failed:', (e as Error)?.message)
    return null
  }
}

/* ── Admin ────────────────────────────────────────────────────────────────── */

export async function trialAdminOverview(db: DB) {
  const counts = { active: 0, converted: 0, expired: 0, cancelled: 0 }
  const statuses = Object.keys(counts) as (keyof typeof counts)[]
  const results = await Promise.all(statuses.map(s => db.from('platform_trials').select('id', { count: 'exact', head: true }).eq('status', s)))
  for (let i = 0; i < statuses.length; i++) {
    const r = results[i]
    if (r.error) throw r.error
    counts[statuses[i]] = r.count || 0
  }
  const decided = counts.converted + counts.expired
  const { data: recent, error } = await db.from('platform_trials')
    .select('id, user_id, plan_id, source, status, started_at, ends_at, converted_at, ended_at, reseller_id, user:user_id(name, email)')
    .order('created_at', { ascending: false }).limit(25)
  if (error) throw error
  return { counts, conversion_rate: decided ? Math.round((counts.converted / decided) * 1000) / 10 : null, recent: recent || [] }
}
