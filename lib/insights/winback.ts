// One-click win-back from the at-risk list (#90). Reuses the growth win-back
// campaign (lib/growth: its message per language, its coupon settings, its
// sender and its send log auto_campaign_sends) — nothing is rebuilt here.
// One manual win-back per customer per day (unique campaign/phone/period); one
// that failed can be tried again, one that may have arrived cannot.
import { supabaseAdmin } from '@/lib/supabase'
import { isHiddenNumber } from '@/lib/channels/types'
import { canUseWhatsApp } from '@/lib/channels/phone-display'
import { EVERY_RECIPIENT_REASONS, failureReason } from '@/lib/message-logs/reasons'
import { resolveProvider } from '@/lib/wa-smart-send'
import { DEFAULT_CONFIG, sanitizeConfig } from '@/lib/growth/auto-config'
import { digits } from '@/lib/growth/core/loyalty-core'
import { firstName, renderTemplate } from '@/lib/growth/core/text'
import { issuePersonalCoupon } from '@/lib/growth/loyalty'
import { textFor } from '@/lib/growth/messages'
import { getGrowthPlan } from '@/lib/growth/plan'
import { pickInstance, sendGrowthMessage } from '@/lib/growth/send'
import { companyName, customerLang, loadSettings } from '@/lib/growth/settings'

export interface WinBackResult { contact_id: string; status: 'sent' | 'failed' | 'already_sent' | 'skipped'; code?: string }
export interface WinBackRun {
  results: WinBackResult[]
  /** Not tried yet: the time was up, or `stopped`. */
  left: string[]
  /** Nobody can be reached at the moment (no number, payment problem …): the reason. */
  stopped: string | null
}

const BUDGET_MS = 18_000
/** Limits of the account: the next customer would get the same answer. */
const STOPS: ReadonlySet<string> = new Set(['plan_limit', 'budget_cap', 'account_suspended', 'no_instance'])
/** Between two messages of a QR number. */
const QR_PAUSE_MS = 2_000

/** The account's win-back campaign row (created disabled with the defaults when missing). */
async function winbackCampaign(ownerId: string): Promise<{ id: string; config: unknown }> {
  const db = supabaseAdmin()
  const { data } = await db.from('auto_campaigns').select('id, config').eq('user_id', ownerId).eq('kind', 'winback').maybeSingle()
  if (data) return data as { id: string; config: unknown }
  const { data: created, error } = await db.from('auto_campaigns')
    .upsert({ user_id: ownerId, kind: 'winback', enabled: false, config: DEFAULT_CONFIG.winback }, { onConflict: 'user_id,kind' })
    .select('id, config').single()
  if (error) throw error
  return created as { id: string; config: unknown }
}

type Person = { id: string; phone: string; name: string | null; variables: Record<string, unknown> | null; opted_out: boolean; is_blocked: boolean }

/** Take today's message to this number. null: it was sent already, is being sent or may have arrived. */
async function claim(ownerId: string, campaignId: string, c: Person, phone: string, period: string): Promise<string | null> {
  const db = supabaseAdmin()
  const key = { campaign_id: campaignId, phone, period_key: period }
  const { data, error } = await db.from('auto_campaign_sends').insert({ ...key, user_id: ownerId, contact_id: c.id, status: 'sending' }).select('id').single()
  if (!error) return data.id
  if (error.code !== '23505') throw error
  const again = await db.from('auto_campaign_sends').update({ status: 'sending', error: null, created_at: new Date().toISOString() })
    .match(key).eq('status', 'failed').neq('error', 'not_confirmed').select('id')
  if (again.error) throw again.error
  return again.data?.[0]?.id || null
}

export async function sendWinBack(ownerId: string, contactIds: string[], opts: { now?: Date; budgetMs?: number } = {}): Promise<WinBackRun> {
  const db = supabaseAdmin()
  const started = Date.now()
  const ids = contactIds.slice(0, 50)
  const [campaign, settings, growthPlan] = await Promise.all([winbackCampaign(ownerId), loadSettings(ownerId), getGrowthPlan(ownerId).catch(() => null)])
  const cfg = sanitizeConfig('winback', campaign.config)
  const [company, instance] = await Promise.all([companyName(ownerId, settings), pickInstance(ownerId, settings.messaging.instance_id)])
  const { data, error } = await db.from('contacts').select('id, phone, name, variables, opted_out, is_blocked').eq('user_id', ownerId).in('id', ids)
  if (error) throw error
  const people = new Map(((data || []) as Person[]).map(c => [c.id, c]))
  if (!instance) return { results: [], left: ids, stopped: 'no_instance' }
  const pause = resolveProvider(instance) === 'wa_web' ? QR_PAUSE_MS : 0
  const period = `manual:${(opts.now || new Date()).toISOString().slice(0, 10)}`

  const results: WinBackResult[] = []
  let tried = 0
  for (let i = 0; i < ids.length; i++) {
    const c = people.get(ids[i])
    if (!c) continue
    const phone = isHiddenNumber(c.phone) || !canUseWhatsApp(c.phone) ? '' : digits(c.phone)
    if (c.opted_out || c.is_blocked || phone.length < 7) { results.push({ contact_id: c.id, status: 'skipped', code: c.opted_out ? 'opted_out' : c.is_blocked ? 'blocked' : 'invalid_phone' }); continue }
    if (tried) {
      if (Date.now() - started + pause > (opts.budgetMs ?? BUDGET_MS)) return { results, left: ids.slice(i), stopped: null }
      if (pause) await new Promise(r => setTimeout(r, pause))
    }
    const claimId = await claim(ownerId, campaign.id, c, phone, period)
    if (!claimId) { results.push({ contact_id: c.id, status: 'already_sent', code: 'already_sent' }); continue }
    tried++
    const lang = customerLang(settings, c.variables)
    const coupon = cfg.coupon.enabled && growthPlan?.features.allow_loyalty ? await issuePersonalCoupon({
      userId: ownerId, prefix: 'BACK', phone, discountType: cfg.coupon.discount_type, discountValue: cfg.coupon.discount_value,
      validDays: cfg.coupon.valid_days, source: 'campaign', description: 'winback',
    }) : null
    const reward = coupon && renderTemplate(textFor(cfg.coupon.discount_type === 'percent' ? 'reward_percent' : 'reward_fixed', lang), { value: cfg.coupon.discount_value })
    const couponLine = coupon ? renderTemplate(textFor('coupon_line', lang), { code: coupon.code, reward: reward || '' }) : ''
    const text = renderTemplate(textFor('winback', lang, cfg.messages), { name: firstName(c.name), company, coupon_line: couponLine ? `\n${couponLine.trim()}` : '' })
    const r = await sendGrowthMessage({ userId: ownerId, phone, text, settings, contactId: c.id, instance, kind: 'auto_winback', timeoutMs: Math.max(3000, 23_000 - (Date.now() - started)) })
    const code = r.ok ? null : (r.errorCode || r.code || 'send_failed').slice(0, 200)
    const why = r.ok ? null : failureReason(r.errorCode || r.code, r.error)
    // Not delivered: its coupon was never seen by anybody.
    if (coupon && why && why !== 'not_confirmed') await db.from('coupons').delete().eq('id', coupon.id).eq('user_id', ownerId)
    const saved = await db.from('auto_campaign_sends').update(why ? { status: 'failed', error: why === 'not_confirmed' ? 'not_confirmed' : code } : { status: 'sent', error: null }).eq('id', claimId)
    if (saved.error) throw saved.error
    if (why && (EVERY_RECIPIENT_REASONS.has(why) || STOPS.has(why))) return { results, left: ids.slice(i), stopped: code }
    results.push(why ? { contact_id: c.id, status: 'failed', code: code || undefined } : { contact_id: c.id, status: 'sent' })
  }
  return { results, left: [], stopped: null }
}
