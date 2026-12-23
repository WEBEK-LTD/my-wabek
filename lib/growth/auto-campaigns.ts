// Ready-made automatic campaigns (roadmap #35): birthday, renewal reminder,
// win-back of inactive customers. One row per (account, kind) in
// auto_campaigns; the runner starts each enabled campaign once per day at its
// send hour in the account's time zone, and its messages go out in batches,
// each in a request of its own (runCampaign). auto_campaign_sends has a
// unique (campaign, phone, period) key, claimed before sending, so a contact
// gets one birthday message per year, one reminder per renewal date and
// offset, one win-back per inactivity streak. Rows with a "manual:" period are
// win-backs sent by hand (lib/insights/winback.ts).
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { BATCH_BUDGET_MS, FUNCTION_LIMIT_MS, LEASE_MS, RECORD_RESERVE_MS, planSleep } from '@/lib/campaign-throughput'
import { kickCronRoute } from '@/lib/cron-kick'
import { EVERY_RECIPIENT_REASONS, failureReason, type FailureReason } from '@/lib/message-logs/reasons'
import { accountTz, selectAll } from '@/lib/reports/server'
import { dayKeyInTz, dayStartInTz } from '@/lib/tz-dates'
import { resolveProvider } from '@/lib/wa-smart-send'
import { daysUntil, isBirthdayToday, parseMonthDay, partsInZone } from './core/schedule'
import { firstName, renderTemplate } from './core/text'
import { issuePersonalCoupon } from './loyalty'
import { textFor } from './messages'
import { getGrowthPlan } from './plan'
import { pickInstance, sendGrowthMessage } from './send'
import { companyName, customerLang, loadSettings } from './settings'
import { AUTO_KINDS, DEFAULT_CONFIG, retryUntilHour, sanitizeConfig, type AutoCampaignConfig, type AutoKind } from './auto-config'
export { AUTO_KINDS, DEFAULT_CONFIG, sanitizeConfig }
export type { AutoCampaignConfig, AutoKind }

const db = () => supabaseAdmin()
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const COLUMNS = 'id, user_id, kind, enabled, config, last_run_at, run_state, lock_until'
export interface AutoCampaignRow {
  id: string; user_id: string; kind: AutoKind; enabled: boolean; config: unknown; last_run_at: string | null
  /** null: the last run is finished, 'running': a batch is being sent, 'more': the next batch follows, else the reason why nobody can get a message. */
  run_state: string | null
  /** No other batch before this time. */
  lock_until: string | null
}

export interface BatchResult {
  /** People to write to who had not got today's message when the batch began. */
  targets: number
  sent: number
  failed: number
  /** The rest follows by itself. */
  more: boolean
  limit_reached: boolean
  /** Nobody can get a message right now, because of the number, the template or the account. */
  reason: FailureReason | null
}

/** Between two messages of a QR number (the default of campaigns too). */
const QR_PAUSE_MS = 3_000
/** Nobody could get a message: next try after this time. */
const RETRY_MS = 30 * 60_000
const KICK_WAIT_MS = 2_500
const KICKS_AT_ONCE = 25
/** No new campaign is started after this long into a runner tick. */
const START_BUDGET_MS = 10_000

/** Stored errors that say nothing about the customer: this message may still be sent. */
const RETRY_CODES = ['no_instance', 'plan_limit', 'budget_cap', 'outside_window']
const refusesEverybody = (r: FailureReason) => EVERY_RECIPIENT_REASONS.has(r)
  || ['no_instance', 'plan_limit', 'budget_cap', 'account_suspended', 'template_params', 'template_format', 'meta_unavailable'].includes(r)
/** One such failure can be the customer's, three in a row are not. */
const vagueReason = (r: FailureReason) => ['unknown', 'meta_generic', 'invalid_param', 'not_confirmed'].includes(r)

interface Person { id: string | null; phone: string; name: string | null; variables: Record<string, unknown> | null }
interface Target extends Person { periodKey: string; vars: Record<string, string | number>; reachable: boolean }
type Day = { year: number; month: number; day: number }

/** LIKE patterns that no date to look for slips through; findTargets checks the date itself. */
function datePatterns(kind: AutoKind, cfg: AutoCampaignConfig, today: Day): string[] {
  const two = (n: number) => String(n).padStart(2, '0')
  if (kind === 'renewal') {
    return cfg.days_before.map(n => {
      const d = new Date(Date.UTC(today.year, today.month - 1, today.day + n))
      return `%${d.getUTCFullYear()}-%${d.getUTCMonth() + 1}-%${d.getUTCDate()}%`
    })
  }
  const days = [[today.month, today.day], ...(today.month === 2 && today.day === 28 ? [[2, 29]] : [])]
  return days.flatMap(([m, d]) => [`%${m}_${d}%`, `%${m}_${two(d)}%`, `%${d}_${m}%`, `%${d}_${two(m)}%`])
}

/** Who should get today's message for this campaign; win-back: `limit` people who had none since their last activity. */
async function findTargets(c: AutoCampaignRow, cfg: AutoCampaignConfig, p: { now: Date; timeZone: string; limit: number; instanceId: string; windowOnly: boolean }): Promise<Target[]> {
  if (c.kind === 'winback') {
    const { data, error } = await db().rpc('auto_winback_targets', {
      p_owner: c.user_id, p_campaign: c.id, p_basis: cfg.basis, p_before: new Date(p.now.getTime() - cfg.inactive_days * 86_400_000).toISOString(),
      p_retry: RETRY_CODES, p_limit: p.limit,
    })
    if (error) throw error
    return ((data || []) as Array<Person & { last_at: string }>).map(({ last_at, ...x }) =>
      ({ ...x, periodKey: `${cfg.basis === 'order' ? 'order' : 'seen'}:${last_at.slice(0, 10)}`, vars: {}, reachable: true }))
  }
  const today = partsInZone(p.now, p.timeZone)
  const rows = await selectAll<Person & { in_window: boolean }>(db().rpc('auto_date_contacts', {
    p_owner: c.user_id, p_field: cfg.field, p_patterns: datePatterns(c.kind, cfg, today), p_instance: p.instanceId,
  }).order('id'))
  return rows.flatMap(({ in_window, ...x }) => {
    const raw = String(x.variables?.[cfg.field] ?? '').trim()
    const reachable = in_window || !p.windowOnly
    if (c.kind === 'birthday') {
      const md = parseMonthDay(raw)
      return md && isBirthdayToday(md, today) ? [{ ...x, periodKey: String(today.year), vars: {}, reachable }] : []
    }
    const days = daysUntil(raw, today)
    return days !== null && cfg.days_before.includes(days)
      ? [{ ...x, periodKey: `${raw.slice(0, 10)}:${days}`, vars: { date: raw.slice(0, 10), days }, reachable }]
      : []
  })
}

/** Take the customer's message of this period. null: it was sent (or is being sent) already. */
async function claim(c: AutoCampaignRow, t: Target): Promise<string | null> {
  const key = { campaign_id: c.id, phone: t.phone, period_key: t.periodKey }
  const { data, error } = await db().from('auto_campaign_sends').insert({ ...key, user_id: c.user_id, contact_id: t.id, status: 'sending' }).select('id').single()
  if (!error) return data.id
  if (error.code !== '23505') throw error
  const again = await db().from('auto_campaign_sends').update({ status: 'sending', error: null, created_at: new Date().toISOString() })
    .match(key).eq('status', 'failed').in('error', RETRY_CODES).select('id')
  if (again.error) throw again.error
  return again.data?.[0]?.id || null
}

/**
 * Send one batch of a campaign: called by the runner, by the batch before it
 * and by "Run now". Only one batch of a campaign runs at a time: null when
 * another one is sending. The day's limit counts for all of them together.
 */
export async function runCampaign(c: AutoCampaignRow, opts: { timeZone: string; allowCoupon: boolean; budgetMs?: number }): Promise<BatchResult | null> {
  const now = new Date()
  const elapsed = () => Date.now() - now.getTime()
  if (c.run_state === 'running' && c.lock_until && Date.parse(c.lock_until) > now.getTime()) return null
  const lease = new Date(now.getTime() + LEASE_MS).toISOString()
  const take = db().from('auto_campaigns').update({
    run_state: 'running', lock_until: lease, last_run_at: now.toISOString(), ...(ranToday(c, opts.timeZone, now) ? {} : { last_run_sent: 0 }),
  }).eq('id', c.id)
  const { data: taken, error: takeError } = await (c.lock_until ? take.eq('lock_until', c.lock_until) : take.is('lock_until', null)).select('id')
  if (takeError) throw takeError
  if (!taken?.length) return null

  const out: BatchResult = { targets: 0, sent: 0, failed: 0, more: false, limit_reached: false, reason: null }
  let before: number | undefined
  try {
    // Left behind by a batch that was cut off: it is not known whether these went out, so they are never sent again.
    const cutOff = await db().from('auto_campaign_sends').update({ status: 'failed', error: 'not_confirmed' })
      .eq('campaign_id', c.id).eq('status', 'sending').not('period_key', 'like', 'manual:%')
    if (cutOff.error) throw cutOff.error
    const today = await selectAll<{ phone: string; status: string; error: string | null }>(db().from('auto_campaign_sends').select('id, phone, status, error')
      .eq('campaign_id', c.id).gte('created_at', dayStartInTz(now, opts.timeZone).toISOString()).not('period_key', 'like', 'manual:%').order('id'))
    before = today.filter(s => s.status === 'sent' || failureReason(s.error) === 'not_confirmed').length

    const cfg = sanitizeConfig(c.kind, c.config)
    const settings = await loadSettings(c.user_id)
    const left = cfg.max_per_run - before
    const limit = Math.min(1000, left)
    const inst = await pickInstance(c.user_id, settings.messaging.instance_id)
    const qr = !!inst && resolveProvider(inst) === 'wa_web'
    const windowOnly = !qr && !settings.messaging.template_name
    if (!inst) out.reason = 'no_instance'
    else if (windowOnly && c.kind === 'winback') out.reason = 'outside_window'

    const done = new Set(today.map(s => s.phone))
    const found = inst && !out.reason && left > 0 ? await findTargets(c, cfg, { now, timeZone: opts.timeZone, limit, instanceId: inst.id, windowOnly }) : []
    const targets = found.filter(t => !done.has(t.phone))
    out.targets = targets.length
    const company = targets.length ? await companyName(c.user_id, settings) : ''
    const withCoupon = cfg.coupon.enabled && opts.allowCoupon && c.kind !== 'renewal'

    let tried = 0, vague = 0
    for (const t of targets.filter(x => x.reachable)) {
      if (out.sent >= left) break
      const pause = planSleep(elapsed(), qr && tried ? QR_PAUSE_MS : 0, opts.budgetMs || BATCH_BUDGET_MS)
      if (pause.endBatch) { out.more = true; break }
      if (pause.sleepMs) await sleep(pause.sleepMs)

      const claimId = await claim(c, t)
      if (!claimId) continue
      const lang = customerLang(settings, t.variables)
      const coupon = withCoupon ? await issuePersonalCoupon({
        userId: c.user_id, prefix: c.kind === 'birthday' ? 'BDAY' : 'BACK', phone: t.phone, discountType: cfg.coupon.discount_type,
        discountValue: cfg.coupon.discount_value, validDays: cfg.coupon.valid_days, source: 'campaign', description: c.kind,
      }) : null
      const reward = coupon && renderTemplate(textFor(cfg.coupon.discount_type === 'percent' ? 'reward_percent' : 'reward_fixed', lang), { value: cfg.coupon.discount_value })
      const text = renderTemplate(textFor(c.kind, lang, cfg.messages), {
        name: firstName(t.name), company, coupon_line: coupon ? `\n${renderTemplate(textFor('coupon_line', lang), { code: coupon.code, reward: reward || '' }).trim()}` : '', ...t.vars,
      })
      tried++
      const r = await sendGrowthMessage({
        userId: c.user_id, phone: t.phone, text, settings, contactId: t.id, instance: inst, kind: `auto_${c.kind}`,
        timeoutMs: Math.max(1000, FUNCTION_LIMIT_MS - RECORD_RESERVE_MS - elapsed()),
      })
      const why = r.ok ? null : failureReason(r.errorCode || r.code, r.error)
      if (coupon && why && why !== 'not_confirmed') await db().from('coupons').delete().eq('id', coupon.id).eq('user_id', c.user_id)
      if (why && refusesEverybody(why)) {
        const { error } = await db().from('auto_campaign_sends').delete().eq('id', claimId)
        if (error) throw error
        out.reason = why
        break
      }
      const { error } = await db().from('auto_campaign_sends').update(why ? { status: 'failed', error: r.errorCode || r.code } : { status: 'sent' }).eq('id', claimId)
      if (error) throw error
      if (why) out.failed++; else out.sent++
      vague = why && vagueReason(why) ? vague + 1 : 0
      if (vague === 3) { out.reason = 'unknown'; break }
    }

    out.limit_reached = out.sent >= left
    if (!out.reason && !out.limit_reached) {
      // A win-back page that was used up: there can be more people behind it.
      if (c.kind === 'winback' && found.length === limit && tried) out.more = true
      // Not one message in the whole batch, for no clear reason: later again, not at once.
      if (out.more && !out.sent && (vague || !tried)) { out.more = false; out.reason = 'unknown' }
      if (!out.more && !out.reason && targets.some(t => !t.reachable)) out.reason = 'outside_window'
    }
  } catch (e) {
    console.error(`[growth/auto] ${c.kind} campaign ${c.id} stopped:`, (e as Error)?.message)
    out.more = false
    out.reason = 'unknown'
  }

  // A campaign that is off was run by hand: nobody tries it again.
  const state = out.more ? 'more' : c.enabled ? out.reason : null
  const { data: ours, error } = await db().from('auto_campaigns').update({
    run_state: state, lock_until: state && !out.more ? new Date(Date.now() + RETRY_MS).toISOString() : null, updated_at: new Date().toISOString(),
    ...(before === undefined ? {} : { last_run_sent: before + out.sent }),
  }).eq('id', c.id).eq('lock_until', lease).select('id')
  if (error) console.error(`[growth/auto] state of campaign ${c.id} not saved:`, error.message)
  // Switched off meanwhile, or not saved: nothing follows by itself.
  if (!ours?.length) out.more = false
  if (out.more && process.env.CAMPAIGN_SELF_CHAIN !== '0') await kickCronRoute('/api/growth/run-jobs', { campaign: c.id }, 1500)
  return out
}

const ranToday = (c: Pick<AutoCampaignRow, 'last_run_at'>, timeZone: string, now: Date) =>
  !!c.last_run_at && dayKeyInTz(c.last_run_at, timeZone) === dayKeyInTz(now, timeZone)

/**
 * Whether a campaign has something to send now: today's run, from its send
 * hour on, or the next batch of a run that began today (also of one that was
 * started by hand). When nobody could get a message it is tried again until
 * retryUntilHour().
 */
export function isDue(c: Omit<AutoCampaignRow, 'id' | 'user_id'>, timeZone: string, now: Date): boolean {
  if (c.lock_until && Date.parse(c.lock_until) > now.getTime()) return false
  const today = ranToday(c, timeZone, now)
  if (today && (c.run_state === 'more' || c.run_state === 'running')) return true
  if (!c.enabled || (today && !c.run_state)) return false
  const { hour } = partsInZone(now, timeZone)
  const { send_hour } = sanitizeConfig(c.kind, c.config)
  return hour >= send_hour && hour < retryUntilHour(send_hour)
}

/** The next batch of a campaign, in a request of its own (POST /api/growth/run-jobs). null: nothing to do. */
export async function continueAutoCampaign(id: string): Promise<BatchResult | null> {
  const { data, error } = await db().from('auto_campaigns').select(COLUMNS).eq('id', id).maybeSingle()
  if (error) throw error
  const c = data as AutoCampaignRow | null
  if (!c) return null
  const timeZone = await accountTz(db(), c.user_id)
  if (!isDue(c, timeZone, new Date())) return null
  const { features } = await getGrowthPlan(c.user_id)
  return features.allow_auto_campaigns && !await isAccountSuspended(c.user_id) ? runCampaign(c, { timeZone, allowCoupon: features.allow_loyalty }) : null
}

/**
 * Runner, every 5 minutes: starts today's runs and goes on with the ones that
 * are open. A new run starts in the first minutes of an hour, so that a
 * campaign switched on later in the day does not go out while it is being set up.
 */
export async function runDueAutoCampaigns(now = new Date()): Promise<{ due: number; started: number }> {
  const q = db().from('auto_campaigns').select(COLUMNS)
  const rows = await selectAll<AutoCampaignRow>((now.getUTCMinutes() < 10 ? q.or('enabled.eq.true,run_state.not.is.null') : q.not('run_state', 'is', null))
    .order('last_run_at', { ascending: true, nullsFirst: true }).order('id'))
  const owners = Array.from(new Set(rows.map(c => c.user_id)))
  const zones = new Map<string, string>()
  for (let i = 0; i < owners.length; i += 200) {
    const { data, error } = await db().from('users').select('id, timezone').in('id', owners.slice(i, i + 200))
    if (error) throw error
    for (const u of data || []) zones.set(u.id, u.timezone || 'UTC')
  }
  const due = rows.filter(c => isDue(c, zones.get(c.user_id) || 'UTC', now))
  const start = async (c: AutoCampaignRow) =>
    (await getGrowthPlan(c.user_id)).features.allow_auto_campaigns && !await isAccountSuspended(c.user_id) && kickCronRoute('/api/growth/run-jobs', { campaign: c.id }, KICK_WAIT_MS)
  const deadline = Date.now() + START_BUDGET_MS
  let started = 0
  for (let i = 0; i < due.length && Date.now() < deadline; i += KICKS_AT_ONCE) {
    const results = await Promise.all(due.slice(i, i + KICKS_AT_ONCE).map(c => start(c).catch(e => {
      console.error(`[growth/auto] campaign ${c.id} not started:`, (e as Error)?.message)
      return false
    })))
    started += results.filter(Boolean).length
  }
  return { due: due.length, started }
}
