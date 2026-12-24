// Growth settings: one JSON document per account (growth_settings, migration
// 180). Server-side helpers; the shape is shared with the dashboard pages.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { GROWTH_LANGS, isGrowthLang, type GrowthLang, type LangText } from './messages'
import { cartStepsProblem, sanitizeCartSteps } from './core/schedule'
import { pageLink } from '@/lib/journeys/landing-blocks'

export interface BrandSettings {
  company_name: string
  logo_url: string
  color: string
  address: string
  tax_id: string
  email: string
  phone: string
  website: string
  footer: string
}

export interface QuoteSettings {
  prefix: string
  next_number: number
  currency: string
  tax_pct: number
  valid_days: number
  terms: Partial<LangText>
  accept_action: 'none' | 'create_order' | 'win_deal'
  notify_owner: boolean
  message: Partial<LangText>
}

export interface LoyaltySettings {
  enabled: boolean
  points_per_unit: number
  min_order: number
  notify_earned: boolean
  keywords_enabled: boolean
  extra_keywords: string[]
  reward_valid_days: number
}

export interface ReferralSettings {
  enabled: boolean
  reward_on: 'signup' | 'purchase'
  referrer_points: number
  friend_points: number
  min_order: number
  notify_referrer: boolean
}

export interface ReviewSettings {
  enabled: boolean
  google_review_url: string
  threshold: number
  delay_hours: number
  on_purchase: boolean
  on_conversation_closed: boolean
  cooldown_days: number
  message: Partial<LangText>
}

export interface CartStepSetting { delay_minutes: number; message: Partial<LangText> }
export interface CartSettings {
  enabled: boolean
  steps: CartStepSetting[]
  expire_days: number
  sources: { woocommerce: boolean; wix: boolean; api: boolean }
}

export interface MessagingSettings {
  default_language: GrowthLang
  /** Cloud API numbers, outside the 24h window: approved template with one body variable ({{1}} = our text). */
  template_name: string
  template_language: string
  instance_id: string
}

export interface GrowthSettings {
  brand: BrandSettings
  quotes: QuoteSettings
  loyalty: LoyaltySettings
  referrals: ReferralSettings
  reviews: ReviewSettings
  cart: CartSettings
  messaging: MessagingSettings
}

export const DEFAULT_SETTINGS: GrowthSettings = {
  brand: { company_name: '', logo_url: '', color: '#0B8A92', address: '', tax_id: '', email: '', phone: '', website: '', footer: '' },
  quotes: { prefix: 'Q-', next_number: 1, currency: 'USD', tax_pct: 0, valid_days: 14, terms: {}, accept_action: 'none', notify_owner: true, message: {} },
  loyalty: { enabled: false, points_per_unit: 1, min_order: 0, notify_earned: true, keywords_enabled: true, extra_keywords: [], reward_valid_days: 30 },
  referrals: { enabled: false, reward_on: 'purchase', referrer_points: 100, friend_points: 50, min_order: 0, notify_referrer: true },
  reviews: { enabled: false, google_review_url: '', threshold: 4, delay_hours: 2, on_purchase: true, on_conversation_closed: false, cooldown_days: 90, message: {} },
  cart: {
    enabled: false,
    steps: [{ delay_minutes: 60, message: {} }, { delay_minutes: 24 * 60, message: {} }],
    expire_days: 7,
    sources: { woocommerce: true, wix: true, api: true },
  },
  messaging: { default_language: 'ar', template_name: '', template_language: '', instance_id: '' },
}

// ── Sanitising ────────────────────────────────────────────────────────────

const s = (v: unknown, max: number, fb = '') => (typeof v === 'string' ? v.trim().slice(0, max) : fb)
const n = (v: unknown, min: number, max: number, fb: number) => {
  const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fb
}
const b = (v: unknown, fb: boolean) => (typeof v === 'boolean' ? v : fb)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

function langText(v: unknown, max = 2000): Partial<LangText> {
  const o = obj(v)
  const out: Partial<LangText> = {}
  for (const l of GROWTH_LANGS) { const t = s(o[l], max); if (t) out[l] = t }
  return out
}

/** A link typed without https:// gets it. '' = not usable: never javascript:, data:, or http where a page loads it (`http`: a link people click). */
export function cleanUrl(v: unknown, http = false): string {
  const raw = s(v, 500)
  const link = pageLink(raw)
  if (link || !http) return link
  return pageLink(raw.replace(/^http:/i, 'https:')) && raw.replace(/^http:/i, 'http:')
}
const templateName = (v: unknown) => s(v, 120).toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '')

export const MAX_OWN_WORDS = 10, MAX_WORD = 30

export interface SettingsProblem { error: string; code: string; field: string; step?: number }

/** What a person typed that cannot be stored; the form keeps it and shows why at `field`. */
export function settingsProblem(raw: unknown, current: GrowthSettings): SettingsProblem | null {
  const r = obj(raw), br = obj(r.brand), lo = obj(r.loyalty), c = obj(r.cart)
  const typed = (v: unknown) => s(v, 1000)
  const links: Array<[field: string, v: unknown, http: boolean]> = [
    ['brand.logo_url', br.logo_url, false], ['brand.website', br.website, true], ['reviews.google_review_url', obj(r.reviews).google_review_url, false],
  ]
  for (const [field, v, http] of links) {
    if (typed(v) && !(typed(v).length <= 500 && cleanUrl(v, http))) return { error: http ? 'Enter a web address' : 'Enter an https address', code: http ? 'link_invalid' : 'link_https', field }
  }
  if (typed(br.color) && !HEX.test(typed(br.color))) return { error: 'Enter a colour such as #0B8A92', code: 'color_invalid', field: 'brand.color' }
  const tpl = obj(r.messaging).template_name
  if (typed(tpl) && !/[a-z0-9]/.test(templateName(tpl))) return { error: 'A template name has only letters a-z, digits and _', code: 'template_name_invalid', field: 'messaging.template_name' }
  if (Array.isArray(lo.extra_keywords)) {
    const words = lo.extra_keywords.map(typed).filter(Boolean)
    if (words.length > MAX_OWN_WORDS || words.some(w => w.length > MAX_WORD)) return { error: `Up to ${MAX_OWN_WORDS} words of ${MAX_WORD} characters`, code: 'too_many_words', field: 'loyalty.extra_keywords' }
  }
  if (Array.isArray(c.steps) || c.expire_days !== undefined) {
    const steps = Array.isArray(c.steps) ? c.steps.map(x => ({ delay_minutes: n(obj(x).delay_minutes, 15, 20160, 60) })) : current.cart.steps
    const p = cartStepsProblem(steps, c.expire_days === undefined ? current.cart.expire_days : expireDays(c.expire_days))
    if (p) return { error: p.code === 'cart_steps_order' ? 'Each reminder must come later than the one before' : 'A reminder must come before the cart is given up', code: p.code, field: 'cart.steps', step: p.step }
  }
  return null
}
const expireDays = (v: unknown) => Math.floor(n(v, 1, 60, 7))

const HEX = /^#[0-9a-fA-F]{6}$/
const CURRENCY = /^[A-Z]{3}$/

export function sanitizeSettings(raw: unknown, base: GrowthSettings = DEFAULT_SETTINGS): GrowthSettings {
  const r = obj(raw)
  const br = obj(r.brand), q = obj(r.quotes), lo = obj(r.loyalty), rf = obj(r.referrals), rv = obj(r.reviews), c = obj(r.cart), m = obj(r.messaging)
  const has = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k)
  const pick = <T,>(o: Record<string, unknown>, k: string, clean: (v: unknown) => T, cur: T): T => (has(o, k) ? clean(o[k]) : cur)

  const steps = has(c, 'steps') && Array.isArray(c.steps)
    ? sanitizeCartSteps<CartStepSetting>((c.steps as unknown[]).map(x => ({ delay_minutes: n(obj(x).delay_minutes, 15, 20160, 60), message: langText(obj(x).message) })))
    : base.cart.steps
  const color = s(br.color, 7)

  return {
    brand: {
      company_name: pick(br, 'company_name', v => s(v, 120), base.brand.company_name),
      logo_url: pick(br, 'logo_url', v => cleanUrl(v), base.brand.logo_url),
      color: has(br, 'color') ? (HEX.test(color) ? color.toUpperCase() : base.brand.color) : base.brand.color,
      address: pick(br, 'address', v => s(v, 400), base.brand.address),
      tax_id: pick(br, 'tax_id', v => s(v, 60), base.brand.tax_id),
      email: pick(br, 'email', v => s(v, 160), base.brand.email),
      phone: pick(br, 'phone', v => s(v, 40), base.brand.phone),
      website: pick(br, 'website', v => cleanUrl(v, true), base.brand.website),
      footer: pick(br, 'footer', v => s(v, 500), base.brand.footer),
    },
    quotes: {
      prefix: pick(q, 'prefix', v => s(v, 12).replace(/[^\p{L}\p{N}\-_/#]/gu, ''), base.quotes.prefix),
      next_number: pick(q, 'next_number', v => Math.floor(n(v, 1, 1e9, 1)), base.quotes.next_number),
      currency: pick(q, 'currency', v => { const x = s(v, 3).toUpperCase(); return CURRENCY.test(x) ? x : base.quotes.currency }, base.quotes.currency),
      tax_pct: pick(q, 'tax_pct', v => n(v, 0, 100, 0), base.quotes.tax_pct),
      valid_days: pick(q, 'valid_days', v => Math.floor(n(v, 1, 365, 14)), base.quotes.valid_days),
      terms: pick(q, 'terms', v => langText(v, 4000), base.quotes.terms),
      accept_action: pick(q, 'accept_action', v => (v === 'create_order' || v === 'win_deal' ? v : 'none'), base.quotes.accept_action),
      notify_owner: pick(q, 'notify_owner', v => b(v, true), base.quotes.notify_owner),
      message: pick(q, 'message', v => langText(v), base.quotes.message),
    },
    loyalty: {
      enabled: pick(lo, 'enabled', v => b(v, false), base.loyalty.enabled),
      points_per_unit: pick(lo, 'points_per_unit', v => n(v, 0, 1000, 1), base.loyalty.points_per_unit),
      min_order: pick(lo, 'min_order', v => n(v, 0, 1e9, 0), base.loyalty.min_order),
      notify_earned: pick(lo, 'notify_earned', v => b(v, true), base.loyalty.notify_earned),
      keywords_enabled: pick(lo, 'keywords_enabled', v => b(v, true), base.loyalty.keywords_enabled),
      extra_keywords: pick(lo, 'extra_keywords', v => (Array.isArray(v) ? v : []).map(x => s(x, MAX_WORD)).filter(Boolean).slice(0, MAX_OWN_WORDS), base.loyalty.extra_keywords),
      reward_valid_days: pick(lo, 'reward_valid_days', v => Math.floor(n(v, 1, 365, 30)), base.loyalty.reward_valid_days),
    },
    referrals: {
      enabled: pick(rf, 'enabled', v => b(v, false), base.referrals.enabled),
      reward_on: pick(rf, 'reward_on', v => (v === 'signup' ? 'signup' : 'purchase'), base.referrals.reward_on),
      referrer_points: pick(rf, 'referrer_points', v => Math.floor(n(v, 0, 1e6, 100)), base.referrals.referrer_points),
      friend_points: pick(rf, 'friend_points', v => Math.floor(n(v, 0, 1e6, 0)), base.referrals.friend_points),
      min_order: pick(rf, 'min_order', v => n(v, 0, 1e9, 0), base.referrals.min_order),
      notify_referrer: pick(rf, 'notify_referrer', v => b(v, true), base.referrals.notify_referrer),
    },
    reviews: {
      enabled: pick(rv, 'enabled', v => b(v, false), base.reviews.enabled),
      google_review_url: pick(rv, 'google_review_url', v => cleanUrl(v), base.reviews.google_review_url),
      threshold: pick(rv, 'threshold', v => Math.round(n(v, 1, 5, 4)), base.reviews.threshold),
      delay_hours: pick(rv, 'delay_hours', v => n(v, 0, 24 * 30, 2), base.reviews.delay_hours),
      on_purchase: pick(rv, 'on_purchase', v => b(v, true), base.reviews.on_purchase),
      on_conversation_closed: pick(rv, 'on_conversation_closed', v => b(v, false), base.reviews.on_conversation_closed),
      cooldown_days: pick(rv, 'cooldown_days', v => Math.floor(n(v, 0, 3650, 90)), base.reviews.cooldown_days),
      message: pick(rv, 'message', v => langText(v), base.reviews.message),
    },
    cart: {
      enabled: pick(c, 'enabled', v => b(v, false), base.cart.enabled),
      steps,
      expire_days: pick(c, 'expire_days', expireDays, base.cart.expire_days),
      sources: has(c, 'sources') ? {
        woocommerce: b(obj(c.sources).woocommerce, true), wix: b(obj(c.sources).wix, true), api: b(obj(c.sources).api, true),
      } : base.cart.sources,
    },
    messaging: {
      default_language: pick(m, 'default_language', v => (isGrowthLang(v) ? v : 'ar'), base.messaging.default_language),
      template_name: pick(m, 'template_name', templateName, base.messaging.template_name),
      template_language: pick(m, 'template_language', v => s(v, 10).replace(/[^A-Za-z_]/g, ''), base.messaging.template_language),
      instance_id: pick(m, 'instance_id', v => s(v, 64), base.messaging.instance_id),
    },
  }
}

// ── Storage ───────────────────────────────────────────────────────────────

export async function loadSettings(userId: string): Promise<GrowthSettings> {
  const { data, error } = await supabaseAdmin().from('growth_settings').select('settings').eq('user_id', userId).maybeSingle()
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('growth_settings (migration 180)', error); return DEFAULT_SETTINGS }
    throw error
  }
  return sanitizeSettings(data?.settings || {}, DEFAULT_SETTINGS)
}

const WORDS_TTL_MS = 30_000
const wordsCache = new Map<string, { words: string[]; until: number }>()

/** The account's own words for "balance" (none while the program or its answers are off). Read for every short customer message, so kept for 30 seconds. */
export async function balanceWords(userId: string): Promise<string[]> {
  const hit = wordsCache.get(userId)
  if (hit && hit.until > Date.now()) return hit.words
  let loyalty: LoyaltySettings
  try { loyalty = (await loadSettings(userId)).loyalty } catch (e) {
    console.error('[growth/settings] balance words:', (e as Error)?.message)
    return []
  }
  const words = loyalty.enabled && loyalty.keywords_enabled ? loyalty.extra_keywords : []
  if (wordsCache.size > 5000) wordsCache.clear()
  wordsCache.set(userId, { words, until: Date.now() + WORDS_TTL_MS })
  return words
}

/** Merge a partial update (only the sections / keys sent) into the stored settings. */
export async function saveSettings(userId: string, patch: unknown): Promise<GrowthSettings> {
  const current = await loadSettings(userId)
  const next = sanitizeSettings(patch, current)
  const { error } = await supabaseAdmin().from('growth_settings')
    .upsert({ user_id: userId, settings: next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
  wordsCache.delete(userId)
  return next
}

/** The language saved on the contact, null when none (or one we have no texts in). */
export function customerLangOf(contactVars?: Record<string, unknown> | null): GrowthLang | null {
  for (const v of [contactVars?.language, contactVars?.lang]) {
    const l = typeof v === 'string' ? v.trim().toLowerCase().slice(0, 2) : ''
    if (isGrowthLang(l)) return l
  }
  return null
}

/** Pick the language for a customer: their saved contact language, else the account default. */
export function customerLang(settings: GrowthSettings, contactVars?: Record<string, unknown> | null, hint?: string | null): GrowthLang {
  const l = String(hint || '').toLowerCase().slice(0, 2)
  return isGrowthLang(l) ? l : customerLangOf(contactVars) || settings.messaging.default_language
}

/** Company name for messages: brand setting → white-label brand name → account name. */
export async function companyName(userId: string, settings: GrowthSettings): Promise<string> {
  if (settings.brand.company_name) return settings.brand.company_name
  const db = supabaseAdmin()
  const { data: wl } = await db.from('white_label_settings').select('brand_name').eq('user_id', userId).maybeSingle()
  if (wl?.brand_name) return String(wl.brand_name)
  const { data: u } = await db.from('users').select('name').eq('id', userId).maybeSingle()
  return String(u?.name || '')
}
