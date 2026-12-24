// Inbound WhatsApp messages → loyalty keywords and referral codes.
// Called by the Cloud API webhook and the WA Web events handler right after
// the STOP/START keywords, before the bots. Returns true when it answered the
// message (the bots then stay quiet for it).
import { supabaseAdmin } from '@/lib/supabase'
import { MAX_COMMAND, commandLang, digits, parseLoyaltyCommand } from './core/loyalty-core'
import { firstName, renderTemplate } from './core/text'
import { activeRewards, findAccount, redeemReward } from './loyalty'
import { textFor, type GrowthLang } from './messages'
import { getGrowthPlan } from './plan'
import { REFERRAL_CODE_RE, getOrCreateCode, inviteText, registerReferral } from './referrals'
import { sendGrowthMessage, findContact } from './send'
import { balanceWords, customerLang, loadSettings } from './settings'
import { isArabicText } from './core/text'

/** Language of the prefilled message of a referral link (referral_friend_message). */
function inviteLang(text: string): GrowthLang | null {
  if (isArabicText(text)) return 'ar'
  if (/\(\s*kod\b|arkadaş/i.test(text)) return 'tr'
  if (/bonjour|invité/i.test(text)) return 'fr'
  return /invited me/i.test(text) ? 'en' : null
}

const moneyText = (v: number) => (Math.round(v * 100) / 100).toString()

export async function handleGrowthInbound(p: { userId: string; instance: Record<string, any>; from: string; text: unknown; contactId: string | null; contactName?: string | null }): Promise<boolean> {
  if (typeof p.text !== 'string' || !p.text.trim()) return false
  const text = p.text.trim()
  const phone = digits(p.from)
  if (p.from.includes('@') || phone.length < 7 || phone.length > 15) return false // groups / @lid JIDs are not customers we can key by phone
  let cmd = parseLoyaltyCommand(text)
  if (!cmd && text.length <= MAX_COMMAND) cmd = parseLoyaltyCommand(text, { balance: await balanceWords(p.userId) })
  const maybeReferral = !cmd && text.length <= 300 && REFERRAL_CODE_RE.test(text)
  if (!cmd && !maybeReferral) return false

  let plan, settings
  try { [plan, settings] = await Promise.all([getGrowthPlan(p.userId), loadSettings(p.userId)]) } catch { return false }

  // Referral code in the friend's first message: record it, let the bots answer as usual.
  if (maybeReferral) {
    if (!plan.features.allow_referrals || !settings.referrals.enabled) return false
    const code = text.match(REFERRAL_CODE_RE)?.[1]?.toUpperCase()
    if (code) {
      try {
        await registerReferral({ userId: p.userId, settings, code, friendPhone: phone, friendName: p.contactName, friendContactId: p.contactId, viaChat: true, lang: inviteLang(text) })
      } catch (e) { console.error('[growth/inbound] referral:', (e as Error)?.message) }
    }
    return false
  }
  if (!cmd) return false

  const contact = await findContact(p.userId, phone)
  const lang = commandLang(text, customerLang(settings, contact?.variables))
  const reply = (body: string, kind: string) => sendGrowthMessage({
    userId: p.userId, phone, text: body, settings, contactId: p.contactId || contact?.id, reply: true, instance: p.instance as never, kind,
  })
  const name = firstName(contact?.name || p.contactName)

  if (cmd.kind === 'referral') {
    if (!plan.features.allow_referrals || !settings.referrals.enabled) return false
    const code = await getOrCreateCode(p.userId, phone, { name: contact?.name || p.contactName, contactId: contact?.id || p.contactId })
    await reply(await inviteText(p.userId, settings, code, lang), 'referral_link')
    return true
  }

  if (!plan.features.allow_loyalty || !settings.loyalty.enabled || !settings.loyalty.keywords_enabled) return false
  const account = await findAccount(p.userId, phone)

  if (cmd.kind === 'balance') {
    await reply(account && account.points_balance > 0
      ? renderTemplate(textFor('loyalty_balance', lang), { name, points: account.points_balance })
      : textFor('loyalty_none', lang), 'loyalty_balance')
    return true
  }

  const rewards = await activeRewards(p.userId)
  const rewardLabel = (r: (typeof rewards)[number]) => r.name || renderTemplate(textFor(r.discount_type === 'percent' ? 'reward_percent' : 'reward_fixed', lang), { value: moneyText(Number(r.discount_value)) })
  if (cmd.kind === 'rewards') {
    if (!rewards.length) { await reply(textFor('loyalty_no_rewards', lang), 'loyalty_rewards'); return true }
    const list = rewards.map((r, i) => renderTemplate(textFor('loyalty_reward_line', lang), { n: i + 1, reward: rewardLabel(r), cost: r.points_cost })).join('\n')
    await reply(renderTemplate(textFor('loyalty_rewards', lang), { points: account?.points_balance || 0, list }), 'loyalty_rewards')
    return true
  }

  // redeem N
  const reward = rewards[cmd.index - 1]
  if (!reward) { await reply(textFor('loyalty_bad_choice', lang), 'loyalty_redeem'); return true }
  const balance = account?.points_balance || 0
  if (!account || balance < reward.points_cost) {
    await reply(renderTemplate(textFor('loyalty_not_enough', lang), { reward: rewardLabel(reward), cost: reward.points_cost, points: balance, missing: reward.points_cost - balance }), 'loyalty_redeem')
    return true
  }
  const r = await redeemReward({ userId: p.userId, settings, account, reward })
  if (!r.ok) {
    // Somebody else may have spent the points a moment ago; anything else is our problem, not a lack of points.
    const now = r.reason === 'insufficient' ? (await findAccount(p.userId, phone))?.points_balance || 0 : 0
    await reply(r.reason === 'insufficient'
      ? renderTemplate(textFor('loyalty_not_enough', lang), { reward: rewardLabel(reward), cost: reward.points_cost, points: now, missing: Math.max(1, reward.points_cost - now) })
      : textFor('loyalty_redeem_failed', lang), 'loyalty_redeem')
    return true
  }
  const expires = r.coupon.expires_at ? new Date(r.coupon.expires_at).toISOString().slice(0, 10) : ''
  const value = renderTemplate(textFor(reward.discount_type === 'percent' ? 'reward_percent' : 'reward_fixed', lang), { value: moneyText(Number(reward.discount_value)) })
  await reply(renderTemplate(textFor('loyalty_redeemed', lang), { code: r.coupon.code, reward: reward.name ? `${reward.name} (${value})` : value, expires, points: r.balance }), 'loyalty_redeem')
  return true
}

/** A conversation was closed in the inbox: schedule a review request when the account wants that. */
export async function onConversationClosed(p: { userId: string; contactId: string }): Promise<void> {
  try {
    const plan = await getGrowthPlan(p.userId)
    if (!plan.features.allow_review_requests) return
    const settings = await loadSettings(p.userId)
    if (!settings.reviews.enabled || !settings.reviews.on_conversation_closed) return
    const { data: c } = await supabaseAdmin().from('contacts').select('id, phone, name').eq('id', p.contactId).eq('user_id', p.userId).maybeSingle()
    if (!c?.phone) return
    const { scheduleReviewRequest } = await import('./reviews')
    await scheduleReviewRequest({ userId: p.userId, settings, phone: c.phone, name: c.name, contactId: c.id, trigger: 'conversation_closed' })
  } catch (e) {
    console.error('[growth/inbound] conversation closed hook:', (e as Error)?.message)
  }
}
