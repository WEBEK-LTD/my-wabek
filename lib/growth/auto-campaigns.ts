// Ready-made automatic campaigns (roadmap #35): birthday, renewal reminder,
// win-back of inactive customers. One row per (account, kind) in
// auto_campaigns; the runner (hourly) runs each enabled campaign once per day
// at its send hour in the account's time zone. auto_campaign_sends has a
// unique (campaign, phone, period) key, claimed before sending, so a contact
// gets one birthday message per year, one reminder per renewal date and
// offset, one win-back per inactivity streak.
import { supabaseAdmin } from '@/lib/supabase'
import { digits } from './core/loyalty-core'
import { daysUntil, isBirthdayToday, parseMonthDay, partsInZone } from './core/schedule'
import { firstName, renderTemplate } from './core/text'
import { issuePersonalCoupon } from './loyalty'
import { GROWTH_LANGS, textFor, type LangText } from './messages'
import { getGrowthPlan } from './plan'
import { sendGrowthMessage } from './send'
import { companyName, customerLang, loadSettings, type GrowthSettings } from './settings'

const db = () => supabaseAdmin()

export const AUTO_KINDS = ['birthday', 'renewal', 'winback'] as const
export type AutoKind = (typeof AUTO_KINDS)[number]

export interface AutoCampaignConfig {
  messages: Partial<LangText>
  send_hour: number
  /** Contact variable holding the date (birthday / renewal). */
  field: string
  /** Renewal: send N days before the date (one message per value). */
  days_before: number[]
  /** Win-back: days without activity. */
  inactive_days: number
  /** Win-back: what counts as activity. */
  basis: 'order' | 'message'
  coupon: { enabled: boolean; discount_type: 'percent' | 'fixed'; discount_value: number; valid_days: number }
  max_per_run: number
}

export const DEFAULT_CONFIG: Record<AutoKind, AutoCampaignConfig> = {
  birthday: { messages: {}, send_hour: 10, field: 'birthday', days_before: [], inactive_days: 0, basis: 'order', coupon: { enabled: false, discount_type: 'percent', discount_value: 10, valid_days: 14 }, max_per_run: 500 },
  renewal: { messages: {}, send_hour: 10, field: 'renewal_date', days_before: [7, 1], inactive_days: 0, basis: 'order', coupon: { enabled: false, discount_type: 'percent', discount_value: 10, valid_days: 14 }, max_per_run: 500 },
  winback: { messages: {}, send_hour: 11, field: '', days_before: [], inactive_days: 60, basis: 'order', coupon: { enabled: true, discount_type: 'percent', discount_value: 15, valid_days: 21 }, max_per_run: 200 },
}

const num = (v: unknown, min: number, max: number, fb: number) => {
  const x = Number(v)
  return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fb
}

export function sanitizeConfig(kind: AutoKind, raw: unknown): AutoCampaignConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const d = DEFAULT_CONFIG[kind]
  const messages: Partial<LangText> = {}
  for (const l of GROWTH_LANGS) { const t = typeof r.messages?.[l] === 'string' ? r.messages[l].trim().slice(0, 1500) : ''; if (t) messages[l] = t }
  const field = typeof r.field === 'string' ? r.field.trim().replace(/[^\w.-]/g, '').slice(0, 60) : d.field
  const days = Array.isArray(r.days_before) ? Array.from(new Set(r.days_before.map((x: unknown) => Math.round(num(x, 0, 90, -1))).filter((x: number) => x >= 0))).slice(0, 3) as number[] : d.days_before
  const c = (r.coupon && typeof r.coupon === 'object' ? r.coupon : {}) as Record<string, unknown>
  return {
    messages,
    send_hour: Math.round(num(r.send_hour, 0, 23, d.send_hour)),
    field: field || d.field,
    days_before: kind === 'renewal' ? (days.length ? days.sort((a, b) => b - a) : d.days_before) : [],
    inactive_days: kind === 'winback' ? Math.round(num(r.inactive_days, 7, 730, d.inactive_days)) : 0,
    basis: r.basis === 'message' ? 'message' : 'order',
    coupon: {
      enabled: typeof c.enabled === 'boolean' ? c.enabled : d.coupon.enabled,
      discount_type: c.discount_type === 'fixed' ? 'fixed' : 'percent',
      discount_value: num(c.discount_value, 0, c.discount_type === 'fixed' ? 1e6 : 100, d.coupon.discount_value),
      valid_days: Math.round(num(c.valid_days, 1, 365, d.coupon.valid_days)),
    },
    max_per_run: Math.round(num(r.max_per_run, 1, 2000, d.max_per_run)),
  }
}

interface Target { phone: string; name: string | null; contactId: string | null; variables: Record<string, unknown> | null; periodKey: string; vars: Record<string, string | number> }

const PAGE = 1000
const MAX_PAGES = 20

/** Contacts with a value in variables[field] (paged). */
async function contactsWithField(userId: string, field: string): Promise<Array<{ id: string; phone: string; name: string | null; variables: Record<string, unknown> | null }>> {
  const out: Array<{ id: string; phone: string; name: string | null; variables: Record<string, unknown> | null }> = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await db().from('contacts').select('id, phone, name, variables')
      .eq('user_id', userId).eq('opted_out', false).eq('is_blocked', false)
      .not(`variables->>${field}`, 'is', null)
      .order('id').range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) { console.error('[growth/auto] contacts query failed:', error.message); break }
    out.push(...((data || []) as typeof out))
    if (!data || data.length < PAGE) break
  }
  return out
}

/** Who should get today's message for this campaign. */
export async function findTargets(userId: string, kind: AutoKind, cfg: AutoCampaignConfig, today: { year: number; month: number; day: number }, now = new Date()): Promise<Target[]> {
  if (kind === 'birthday') {
    const rows = await contactsWithField(userId, cfg.field)
    return rows.flatMap(c => {
      const md = parseMonthDay(c.variables?.[cfg.field] as string)
      return md && isBirthdayToday(md, today) ? [{ phone: c.phone, name: c.name, contactId: c.id, variables: c.variables, periodKey: String(today.year), vars: {} }] : []
    })
  }
  if (kind === 'renewal') {
    const rows = await contactsWithField(userId, cfg.field)
    return rows.flatMap(c => {
      const raw = String(c.variables?.[cfg.field] ?? '')
      const d = daysUntil(raw, today)
      return d !== null && cfg.days_before.includes(d)
        ? [{ phone: c.phone, name: c.name, contactId: c.id, variables: c.variables, periodKey: `${raw.slice(0, 10)}:${d}`, vars: { date: raw.slice(0, 10), days: d } }]
        : []
    })
  }
  // win-back
  const cutoff = new Date(now.getTime() - cfg.inactive_days * 86_400_000).toISOString()
  if (cfg.basis === 'order') {
    const { data } = await db().from('loyalty_accounts').select('phone, name, contact_id, last_order_at')
      .eq('user_id', userId).gt('orders_count', 0).lt('last_order_at', cutoff).order('last_order_at', { ascending: false }).limit(cfg.max_per_run * 3)
    return (data || []).map(a => ({ phone: a.phone, name: a.name, contactId: a.contact_id, variables: null, periodKey: `order:${String(a.last_order_at).slice(0, 10)}`, vars: {} }))
  }
  const { data } = await db().from('contacts').select('id, phone, name, variables, last_seen')
    .eq('user_id', userId).eq('opted_out', false).eq('is_blocked', false).lt('last_seen', cutoff)
    .order('last_seen', { ascending: false }).limit(cfg.max_per_run * 3)
  return (data || []).map(c => ({ phone: c.phone, name: c.name, contactId: c.id, variables: c.variables as Record<string, unknown> | null, periodKey: `seen:${String(c.last_seen).slice(0, 10)}`, vars: {} }))
}

const KEY: Record<AutoKind, 'birthday' | 'renewal' | 'winback'> = { birthday: 'birthday', renewal: 'renewal', winback: 'winback' }

/** Run one campaign now (daily runner, or "run now" from the dashboard). */
export async function runCampaign(campaign: { id: string; user_id: string; kind: AutoKind; config: unknown }, opts: { settings?: GrowthSettings; allowCoupon?: boolean; now?: Date; timeZone?: string } = {}) {
  const now = opts.now || new Date()
  const settings = opts.settings || await loadSettings(campaign.user_id)
  const cfg = sanitizeConfig(campaign.kind, campaign.config)
  const today = partsInZone(now, opts.timeZone || 'UTC')
  const targets = (await findTargets(campaign.user_id, campaign.kind, cfg, today, now)).filter(t => digits(t.phone).length >= 7)
  const company = await companyName(campaign.user_id, settings)
  let sent = 0, failed = 0
  for (const t of targets) {
    if (sent >= cfg.max_per_run) break
    const phone = digits(t.phone)
    const { data: claim, error } = await db().from('auto_campaign_sends').insert({
      user_id: campaign.user_id, campaign_id: campaign.id, contact_id: t.contactId, phone, period_key: t.periodKey, status: 'sending',
    }).select('id').single()
    if (error) continue // already sent for this period (unique key)
    const lang = customerLang(settings, t.variables)
    let couponLine = ''
    if (cfg.coupon.enabled && opts.allowCoupon && campaign.kind !== 'renewal') {
      const coupon = await issuePersonalCoupon({
        userId: campaign.user_id, prefix: campaign.kind === 'birthday' ? 'BDAY' : 'BACK', phone, discountType: cfg.coupon.discount_type,
        discountValue: cfg.coupon.discount_value, validDays: cfg.coupon.valid_days, source: 'campaign', description: campaign.kind,
      })
      if (coupon) {
        const reward = renderTemplate(textFor(cfg.coupon.discount_type === 'percent' ? 'reward_percent' : 'reward_fixed', lang), { value: cfg.coupon.discount_value })
        couponLine = renderTemplate(textFor('coupon_line', lang), { code: coupon.code, reward })
      }
    }
    const text = renderTemplate(textFor(KEY[campaign.kind], lang, cfg.messages), {
      name: firstName(t.name), company, coupon_line: couponLine ? `\n${couponLine.trim()}` : '', ...t.vars,
    })
    const r = await sendGrowthMessage({ userId: campaign.user_id, phone, text, settings, contactId: t.contactId, kind: `auto_${campaign.kind}` })
    await db().from('auto_campaign_sends').update({ status: r.ok ? 'sent' : 'failed', error: r.ok ? null : (r.code || r.error || 'failed').slice(0, 200) }).eq('id', claim.id)
    if (r.ok) sent++; else failed++
  }
  await db().from('auto_campaigns').update({ last_run_at: now.toISOString(), last_run_sent: sent, updated_at: now.toISOString() }).eq('id', campaign.id)
  return { targets: targets.length, sent, failed }
}

/** Runner: every enabled campaign whose send hour has come today (account time zone) and that has not run today. */
export async function runDueAutoCampaigns(now = new Date()): Promise<{ campaigns: number; sent: number }> {
  const { data: rows } = await db().from('auto_campaigns').select('id, user_id, kind, config, last_run_at').eq('enabled', true).limit(500)
  let campaigns = 0, sent = 0
  const tzCache = new Map<string, string>()
  for (const c of rows || []) {
    let tz = tzCache.get(c.user_id)
    if (!tz) {
      const { data: u } = await db().from('users').select('timezone').eq('id', c.user_id).maybeSingle()
      tz = (u?.timezone as string) || 'UTC'
      tzCache.set(c.user_id, tz)
    }
    const cfg = sanitizeConfig(c.kind as AutoKind, c.config)
    const local = partsInZone(now, tz)
    if (local.hour < cfg.send_hour) continue
    if (c.last_run_at) {
      const last = partsInZone(new Date(c.last_run_at), tz)
      if (last.year === local.year && last.month === local.month && last.day === local.day) continue
    }
    const plan = await getGrowthPlan(c.user_id).catch(() => null)
    if (!plan?.features.allow_auto_campaigns) continue
    const r = await runCampaign({ id: c.id, user_id: c.user_id, kind: c.kind as AutoKind, config: c.config }, { now, timeZone: tz, allowCoupon: plan.features.allow_loyalty })
    campaigns++
    sent += r.sent
  }
  return { campaigns, sent }
}
