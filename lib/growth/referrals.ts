// Referral program "bring a friend" (roadmap #70) — database side.
//
// Each customer gets one code (referral_codes). The public link /ref/<code>
// shows the business and opens a WhatsApp chat with a prefilled message that
// contains the code; when the friend sends it, the inbound hook
// (lib/growth/inbound.ts) records the referral. The API can also record one
// (POST /api/v1/growth/referrals) for sign-ups on the account's own site.
// The referrer is rewarded on the friend's sign-up or first purchase (settings).
import { supabaseAdmin } from '@/lib/supabase'
import { digits, randomCode } from './core/loyalty-core'
import { firstName, renderTemplate } from './core/text'
import { applyPoints, getOrCreateAccount } from './loyalty'
import { textFor, type GrowthLang } from './messages'
import { findContact, sendGrowthMessage, publicBaseUrl } from './send'
import { companyName, customerLang, customerLangOf, type GrowthSettings } from './settings'

const db = () => supabaseAdmin()

export interface ReferralCode {
  id: string; user_id: string; code: string; phone: string; name: string | null; contact_id: string | null
  clicks: number; signups: number; conversions: number; points_earned: number; revenue: number; created_at: string
}

export const referralLink = (code: string) => `${publicBaseUrl()}/ref/${encodeURIComponent(code)}`

/**
 * A referral code in the friend's prefilled first message: "(code ABC2345)",
 * "(الرمز ABC2345)", "(kod …)" — the keyword is required so ordinary words
 * never trigger a lookup.
 */
export const REFERRAL_CODE_RE = /(?:code|الرمز|kod)\s*:?\s*([A-HJ-NP-Z2-9]{7})(?![A-Z0-9])/i

export async function getOrCreateCode(userId: string, phone: string, extra: { name?: string | null; contactId?: string | null } = {}): Promise<ReferralCode> {
  const p = digits(phone)
  if (p.length < 7) throw new Error('invalid_phone')
  const { data: existing } = await db().from('referral_codes').select('*').eq('user_id', userId).eq('phone', p).maybeSingle()
  if (existing) return existing as ReferralCode
  for (let i = 0; i < 5; i++) {
    const { data, error } = await db().from('referral_codes').insert({
      user_id: userId, phone: p, code: randomCode(7), name: extra.name || null, contact_id: extra.contactId || null,
    }).select('*').single()
    if (!error) return data as ReferralCode
    if (error.code !== '23505') throw error
    // phone raced in, or code collision: re-read the phone first
    const { data: again } = await db().from('referral_codes').select('*').eq('user_id', userId).eq('phone', p).maybeSingle()
    if (again) return again as ReferralCode
  }
  throw new Error('code_generation_failed')
}

export async function findCodeByCode(code: string): Promise<ReferralCode | null> {
  const c = String(code || '').trim().toUpperCase()
  if (!/^[A-Z0-9]{4,12}$/.test(c)) return null
  const { data } = await db().from('referral_codes').select('*').eq('code', c).limit(1)
  return (data?.[0] as ReferralCode) || null
}

async function bump(codeId: string, by: { clicks?: number; signups?: number; conversions?: number; points?: number; revenue?: number }) {
  const { error } = await db().rpc('referral_bump', {
    p_code: codeId, p_clicks: by.clicks || 0, p_signups: by.signups || 0, p_conversions: by.conversions || 0, p_points: by.points || 0, p_revenue: by.revenue || 0,
  })
  if (error) console.error('[growth/referrals] count failed:', error.message)
}

export async function trackClick(codeId: string) { await bump(codeId, { clicks: 1 }) }

async function rewardReferrer(p: {
  settings: GrowthSettings; code: ReferralCode; referralId: string; friendName: string; event: 'signup' | 'purchase'; orderRef?: string | null; silent?: boolean
}): Promise<number> {
  const pts = p.settings.referrals.referrer_points
  if (pts <= 0) return 0
  const account = await getOrCreateAccount(p.code.user_id, p.code.phone, { name: p.code.name, contactId: p.code.contact_id })
  const r = await applyPoints({ account, points: pts, kind: 'referral', orderRef: null, note: `referral:${p.referralId}` })
  if (!r.ok) return 0
  await db().from('referrals').update({ status: 'rewarded', rewarded_at: new Date().toISOString(), referrer_points: pts }).eq('id', p.referralId)
  if (p.settings.referrals.notify_referrer && !p.silent) {
    const contact = await findContact(p.code.user_id, p.code.phone)
    const lang = customerLang(p.settings, contact?.variables)
    const text = renderTemplate(textFor('referral_rewarded', lang), {
      name: firstName(p.code.name || contact?.name), friend: firstName(p.friendName) || '', points: pts, balance: r.balance,
      when: textFor(p.event === 'signup' ? 'referral_did_signup' : 'referral_did_purchase', lang),
    })
    await sendGrowthMessage({ userId: p.code.user_id, phone: p.code.phone, text, settings: p.settings, contactId: p.code.contact_id, kind: 'referral_rewarded' })
  }
  return pts
}

/**
 * A friend arrived with `code`. Ignored when the program is off, the friend
 * is the referrer, the friend was already referred, or the friend is already a
 * customer with orders (a referral is for new customers).
 */
export async function registerReferral(p: {
  userId: string; settings: GrowthSettings; code: string; friendPhone: string; friendName?: string | null; friendContactId?: string | null
  /** true when the friend's first WhatsApp message carried the code (we can welcome them in the window). */
  viaChat?: boolean
  /** Language of the friend's message, for somebody whose own is not known yet. */
  lang?: GrowthLang | null
}): Promise<{ ok: boolean; reason?: string; referralId?: string }> {
  if (!p.settings.referrals.enabled) return { ok: false, reason: 'disabled' }
  const code = await findCodeByCode(p.code)
  if (!code || code.user_id !== p.userId) return { ok: false, reason: 'unknown_code' }
  const friend = digits(p.friendPhone)
  if (friend.length < 7) return { ok: false, reason: 'invalid_phone' }
  if (friend === code.phone) return { ok: false, reason: 'self_referral' }
  const { data: buyer } = await db().from('loyalty_accounts').select('orders_count').eq('user_id', p.userId).eq('phone', friend).maybeSingle()
  if (buyer && Number(buyer.orders_count) > 0) return { ok: false, reason: 'existing_customer' }

  const { data: ref, error } = await db().from('referrals').insert({
    user_id: p.userId, code_id: code.id, friend_phone: friend, friend_name: p.friendName || null, friend_contact_id: p.friendContactId || null, status: 'signed_up',
  }).select('id').single()
  if (error) return { ok: false, reason: error.code === '23505' ? 'already_referred' : 'failed' }
  await bump(code.id, { signups: 1 })

  // Friend's welcome points (if any) and welcome message.
  let bonus = ''
  const contact = await findContact(p.userId, friend)
  const lang = customerLang(p.settings, contact?.variables, customerLangOf(contact?.variables) || p.lang)
  if (p.settings.referrals.friend_points > 0) {
    const acc = await getOrCreateAccount(p.userId, friend, { name: p.friendName, contactId: p.friendContactId })
    const r = await applyPoints({ account: acc, points: p.settings.referrals.friend_points, kind: 'signup', note: `referral:${ref.id}` })
    if (r.ok) {
      await db().from('referrals').update({ friend_points: p.settings.referrals.friend_points }).eq('id', ref.id)
      bonus = renderTemplate(textFor('referral_friend_bonus', lang), { points: p.settings.referrals.friend_points })
    }
  }
  if (p.viaChat) {
    const company = await companyName(p.userId, p.settings)
    const text = renderTemplate(textFor('referral_friend_welcome', lang), { company, name: firstName(p.friendName), referrer: firstName(code.name) || textFor('referral_a_friend', lang), bonus: bonus ? ` ${bonus.trim()}` : '' })
    await sendGrowthMessage({ userId: p.userId, phone: friend, text, settings: p.settings, contactId: p.friendContactId, reply: true, kind: 'referral_welcome' })
  }
  if (p.settings.referrals.reward_on === 'signup') {
    const pts = await rewardReferrer({ settings: p.settings, code, referralId: ref.id, friendName: p.friendName || '', event: 'signup' })
    if (pts) await bump(code.id, { conversions: 1, points: pts })
  }
  return { ok: true, referralId: ref.id }
}

/** The friend's first purchase: converts the referral (and rewards when reward_on = purchase; `silent` = without telling the referrer). */
export async function onFriendPurchase(p: { userId: string; settings: GrowthSettings; phone: string; orderRef: string; amount: number; silent?: boolean }): Promise<void> {
  const friend = digits(p.phone)
  const { data: ref } = await db().from('referrals').select('*').eq('user_id', p.userId).eq('friend_phone', friend).maybeSingle()
  if (!ref || ref.status !== 'signed_up') {
    if (ref && ref.status === 'rewarded' && !ref.order_ref) {
      // Rewarded on sign-up: still count the first purchase as revenue.
      await db().from('referrals').update({ order_ref: p.orderRef, order_amount: p.amount, converted_at: new Date().toISOString() }).eq('id', ref.id)
      await bump(ref.code_id, { revenue: p.amount })
    }
    return
  }
  if (p.amount < p.settings.referrals.min_order) return
  const { data: claimed } = await db().from('referrals')
    .update({ status: 'converted', order_ref: p.orderRef, order_amount: p.amount, converted_at: new Date().toISOString() })
    .eq('id', ref.id).eq('status', 'signed_up').select('id').maybeSingle()
  if (!claimed) return // another webhook got here first
  const { data: code } = await db().from('referral_codes').select('*').eq('id', ref.code_id).maybeSingle()
  if (!code) return
  let pts = 0
  if (p.settings.referrals.enabled && p.settings.referrals.reward_on === 'purchase') {
    pts = await rewardReferrer({ settings: p.settings, code: code as ReferralCode, referralId: ref.id, friendName: ref.friend_name || '', event: 'purchase', orderRef: p.orderRef, silent: p.silent })
  }
  await bump(code.id, { conversions: 1, points: pts, revenue: p.amount })
}

/** The customer's invite message (link + code), e.g. in reply to "invite". */
export async function inviteText(userId: string, settings: GrowthSettings, code: ReferralCode, lang: GrowthLang): Promise<string> {
  const company = await companyName(userId, settings)
  return renderTemplate(textFor('referral_link', lang), {
    company, link: referralLink(code.code), code: code.code, points: settings.referrals.referrer_points,
    when: textFor(settings.referrals.reward_on === 'signup' ? 'referral_when_signup' : 'referral_when_purchase', lang),
  })
}
