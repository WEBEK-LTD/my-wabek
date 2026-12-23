// One-click win-back from the at-risk list (#90). Reuses the growth win-back
// campaign (lib/growth: its message per language, its coupon settings, its
// sender and its send log auto_campaign_sends) — nothing is rebuilt here.
// One manual win-back per customer per day (unique campaign/phone/period).
import { supabaseAdmin } from '@/lib/supabase'
import { isHiddenNumber } from '@/lib/channels/types'
import { DEFAULT_CONFIG, sanitizeConfig } from '@/lib/growth/auto-config'
import { digits } from '@/lib/growth/core/loyalty-core'
import { firstName, renderTemplate } from '@/lib/growth/core/text'
import { issuePersonalCoupon } from '@/lib/growth/loyalty'
import { textFor } from '@/lib/growth/messages'
import { getGrowthPlan } from '@/lib/growth/plan'
import { sendGrowthMessage } from '@/lib/growth/send'
import { companyName, customerLang, loadSettings } from '@/lib/growth/settings'

export interface WinBackResult { contact_id: string; status: 'sent' | 'failed' | 'already_sent' | 'skipped'; code?: string }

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

export async function sendWinBack(ownerId: string, contactIds: string[], now = new Date()): Promise<WinBackResult[]> {
  const db = supabaseAdmin()
  const [campaign, settings, growthPlan] = await Promise.all([winbackCampaign(ownerId), loadSettings(ownerId), getGrowthPlan(ownerId).catch(() => null)])
  const cfg = sanitizeConfig('winback', campaign.config)
  const company = await companyName(ownerId, settings)
  const { data: contacts, error } = await db.from('contacts').select('id, phone, name, variables, opted_out, is_blocked')
    .eq('user_id', ownerId).in('id', contactIds.slice(0, 50))
  if (error) throw error
  const period = `manual:${now.toISOString().slice(0, 10)}`
  const out: WinBackResult[] = []
  for (const c of (contacts || []) as Array<{ id: string; phone: string; name: string | null; variables: Record<string, unknown> | null; opted_out: boolean; is_blocked: boolean }>) {
    const phone = isHiddenNumber(c.phone) ? '' : digits(c.phone)
    if (c.opted_out || c.is_blocked || phone.length < 7) { out.push({ contact_id: c.id, status: 'skipped', code: c.opted_out ? 'opted_out' : c.is_blocked ? 'blocked' : 'invalid_phone' }); continue }
    const { data: claim, error: claimErr } = await db.from('auto_campaign_sends').insert({
      user_id: ownerId, campaign_id: campaign.id, contact_id: c.id, phone, period_key: period, status: 'sending',
    }).select('id').single()
    if (claimErr || !claim) { out.push({ contact_id: c.id, status: 'already_sent' }); continue }
    const lang = customerLang(settings, c.variables)
    let couponLine = ''
    if (cfg.coupon.enabled && growthPlan?.features.allow_loyalty) {
      const coupon = await issuePersonalCoupon({
        userId: ownerId, prefix: 'BACK', phone, discountType: cfg.coupon.discount_type, discountValue: cfg.coupon.discount_value,
        validDays: cfg.coupon.valid_days, source: 'campaign', description: 'winback',
      })
      if (coupon) {
        const reward = renderTemplate(textFor(cfg.coupon.discount_type === 'percent' ? 'reward_percent' : 'reward_fixed', lang), { value: cfg.coupon.discount_value })
        couponLine = renderTemplate(textFor('coupon_line', lang), { code: coupon.code, reward })
      }
    }
    const text = renderTemplate(textFor('winback', lang, cfg.messages), { name: firstName(c.name), company, coupon_line: couponLine ? `\n${couponLine.trim()}` : '' })
    const r = await sendGrowthMessage({ userId: ownerId, phone, text, settings, contactId: c.id, kind: 'auto_winback' })
    await db.from('auto_campaign_sends').update({ status: r.ok ? 'sent' : 'failed', error: r.ok ? null : (r.code || r.error || 'failed').slice(0, 200) }).eq('id', claim.id)
    out.push(r.ok ? { contact_id: c.id, status: 'sent' } : { contact_id: c.id, status: 'failed', code: r.code || 'send_failed' })
  }
  return out
}
