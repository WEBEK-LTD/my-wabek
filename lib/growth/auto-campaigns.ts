// Ready-made automatic campaigns (roadmap #35): birthday, renewal reminder,
// win-back of inactive customers. One row per (account, kind) in
// auto_campaigns; the runner (hourly) runs each enabled campaign once per day
// at its send hour in the account's time zone. auto_campaign_sends has a
// unique (campaign, phone, period) key, claimed before sending, so a contact
// gets one birthday message per year, one reminder per renewal date and
// offset, one win-back per inactivity streak.
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { digits } from './core/loyalty-core'
import { daysUntil, isBirthdayToday, parseMonthDay, partsInZone } from './core/schedule'
import { firstName, renderTemplate } from './core/text'
import { issuePersonalCoupon } from './loyalty'
import { textFor } from './messages'
import { getGrowthPlan } from './plan'
import { sendGrowthMessage } from './send'
import { companyName, customerLang, loadSettings, type GrowthSettings } from './settings'
import { AUTO_KINDS, DEFAULT_CONFIG, sanitizeConfig, type AutoCampaignConfig, type AutoKind } from './auto-config'
export { AUTO_KINDS, DEFAULT_CONFIG, sanitizeConfig }
export type { AutoCampaignConfig, AutoKind }

const db = () => supabaseAdmin()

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
    if (!plan?.features.allow_auto_campaigns || await isAccountSuspended(c.user_id)) continue
    const r = await runCampaign({ id: c.id, user_id: c.user_id, kind: c.kind as AutoKind, config: c.config }, { now, timeZone: tz, allowCoupon: plan.features.allow_loyalty })
    campaigns++
    sent += r.sent
  }
  return { campaigns, sent }
}
