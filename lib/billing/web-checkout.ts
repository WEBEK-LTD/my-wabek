// Website checkout switch (Admin → Settings → Billing, system_settings
// 'web_checkout_enabled', default OFF — migration 391).
//
// OFF: every way to START a WABEK Stripe Checkout is refused with
//   403 { code: 'web_checkout_disabled' } — new subscriptions and plan changes,
//   platform-billed reseller plans and legacy Stripe Connect reseller plans
//   (both charge WABEK plans through Stripe Checkout).
// Still allowed: the Stripe portal / cancel of legacy subscriptions, Stripe
//   webhooks, gift codes, Apple / Google notifications, and resellers billing
//   their customers with their OWN Stripe keys ('own_keys' mode, lib/reseller-stripe.ts).
import { getSetting } from '../settings'

export const WEB_CHECKOUT_SETTING = 'web_checkout_enabled'
export const ANDROID_BILLING_SETTING = 'android_billing_live'
export const SUPPORT_WHATSAPP_SETTING = 'support_whatsapp_number'

/** Truthy only for an explicit true / "true" / 1 (a missing row = OFF). */
export function settingEnabled(v: unknown): boolean {
  return v === true || v === 1 || v === 'true' || v === '1'
}

/** Read with lib/settings.ts' 60-second cache. */
export async function isWebCheckoutEnabled(): Promise<boolean> {
  return settingEnabled(await getSetting(WEB_CHECKOUT_SETTING, false))
}

/**
 * Whether customers are told they can subscribe in the Android app. The Google Play
 * key alone is not enough: it is set for testing, before the app version with
 * billing is public (Admin → Settings → Billing, default OFF).
 */
export async function isAndroidBillingLive(): Promise<boolean> {
  return settingEnabled(await getSetting(ANDROID_BILLING_SETTING, false))
}

/** Digits of the platform support WhatsApp number ('' when not set or not plausible). */
export function normalizeWhatsAppNumber(v: unknown): string {
  const digits = typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\D/g, '') : ''
  return digits.length >= 8 && digits.length <= 15 ? digits : ''
}

/** One or more numbers, separated by a comma, a semicolon, a new line or the "+" of the next one. */
export function normalizeWhatsAppNumbers(v: unknown): string[] {
  const parts = typeof v === 'string' ? v.split(/[,،;\n]+|\s+(?=\+)/) : [v]
  return Array.from(new Set(parts.map(normalizeWhatsAppNumber).filter(Boolean))).slice(0, 5)
}

export async function supportWhatsAppNumbers(): Promise<string[]> {
  return normalizeWhatsAppNumbers(await getSetting(SUPPORT_WHATSAPP_SETTING, ''))
}

const MESSAGES = {
  en: 'Online card payments are paused. To upgrade, contact our support team, use the WABEK app on iPhone, or pay through Wix if you installed WABEK from the Wix App Market.',
  ar: 'الدفع بالبطاقة عبر الموقع متوقف حاليًا. للترقية تواصل مع فريق الدعم، أو استخدم تطبيق WABEK على iPhone، أو ادفع عبر Wix إذا ثبّتّ WABEK من متجر تطبيقات Wix.',
} as const

export function webCheckoutDisabledMessage(lang?: string | null): string {
  return String(lang || '').toLowerCase().startsWith('ar') ? MESSAGES.ar : MESSAGES.en
}

/** Language from body.lang / ?lang / the wabek_lang cookie / Accept-Language. */
export function requestLang(req: { headers?: Record<string, unknown>; body?: unknown; query?: Record<string, unknown>; cookies?: Record<string, unknown> }): 'ar' | 'en' {
  const pick = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) ? String(v[0] || '') : '')
  const explicit = pick((req.body as Record<string, unknown> | undefined)?.lang) || pick(req.query?.lang) || pick(req.cookies?.wabek_lang)
  const header = pick(req.headers?.['accept-language'])
  return (explicit || header).trim().toLowerCase().startsWith('ar') ? 'ar' : 'en'
}

export interface CheckoutGateInput {
  /** Reseller billing mode of the customer (null = WABEK's own plans). */
  resellerMode: 'own_keys' | 'connect' | 'platform' | null
  enabled: boolean
}

/** null = checkout may start; otherwise the 403 body to send. */
export function checkoutGate(p: CheckoutGateInput, lang?: string | null): { status: 403; body: { error: string; code: 'web_checkout_disabled' } } | null {
  if (p.enabled) return null
  // Resellers charging their customers with their own Stripe keys are not WABEK's checkout.
  if (p.resellerMode === 'own_keys') return null
  return { status: 403, body: { error: webCheckoutDisabledMessage(lang), code: 'web_checkout_disabled' } }
}
