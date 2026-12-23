// Add-ons marketplace (roadmap #126) — pure logic, no database / network,
// no Node built-ins (client pages import it). Signatures and install tokens
// live in ./crypto.ts (server only).
// Shared by the API (lib/platform-growth/marketplace/server.ts), the partner
// and admin UIs and the unit tests (tests/platform-growth/marketplace.test.ts).

import { isCurrencyCode } from '../../currencies'
export const MKT_LANGS = ['en', 'ar', 'fr', 'tr'] as const
export type MktLang = (typeof MKT_LANGS)[number]
export type LangText = Partial<Record<MktLang, string>>

// Same names as API_KEY_PERMISSIONS in lib/api-key-auth.ts (kept here so this
// module stays import-free; tests/platform-growth/marketplace.test.ts checks
// that both lists agree).
export const MKT_SCOPES = ['send', 'contacts:read', 'contacts:write', 'otp', 'crm:read', 'crm:write', 'hooks'] as const
export type MktScope = (typeof MKT_SCOPES)[number]

export const MKT_KINDS = ['integration', 'template', 'automation'] as const
export type MktKind = (typeof MKT_KINDS)[number]

export const MKT_CATEGORIES = ['ecommerce', 'crm', 'marketing', 'support', 'productivity', 'analytics', 'payments', 'other'] as const
export type MktCategory = (typeof MKT_CATEGORIES)[number]

export type MktPricing = { model: 'free' } | { model: 'one_time'; amount: number; currency: string }

export interface QuickReplyTemplate { title: string; message: string; shortcut?: string }

export interface MktManifest {
  name: string
  slug: string
  version: string
  kind: MktKind
  category: MktCategory
  tagline: LangText
  description: LangText
  pricing: MktPricing
  scopes: MktScope[]
  install_webhook_url?: string
  template?: { quick_replies: QuickReplyTemplate[] }
  support_email: string
  privacy_url?: string
  website_url?: string
  icon_url?: string
}

export interface ManifestError { field: string; code: string }

export const MKT_LIMITS = {
  name: 60, slug: 48, tagline: 140, description: 4000, quickReplies: 50, qrTitle: 100, qrMessage: 4096, qrShortcut: 30,
  priceMin: 1, priceMax: 10000,
} as const

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/
const SHORTCUT_RE = /^[a-z0-9_-]{1,30}$/i

export function slugify(s: string): string {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MKT_LIMITS.slug)
}

function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim() || v.length > 500) return null
  try {
    const u = new URL(v.trim())
    if (u.protocol !== 'https:' || u.username || u.password) return null
    return u.toString()
  } catch { return null }
}

function langText(v: unknown, max: number): LangText | null {
  if (typeof v === 'string') v = { en: v }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const out: LangText = {}
  for (const l of MKT_LANGS) {
    const s = (v as Record<string, unknown>)[l]
    if (s === undefined || s === null || s === '') continue
    if (typeof s !== 'string' || s.trim().length > max) return null
    if (s.trim()) out[l] = s.trim()
  }
  return out
}

/** Validates a partner's manifest JSON. English name / tagline / description are required; other languages fall back to English. */
export function validateManifest(raw: unknown): { ok: true; manifest: MktManifest } | { ok: false; errors: ManifestError[] } {
  const errors: ManifestError[] = []
  const err = (field: string, code: string) => { errors.push({ field, code }) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: [{ field: 'manifest', code: 'invalid' }] }
  const r = raw as Record<string, unknown>

  const name = typeof r.name === 'string' ? r.name.trim() : ''
  if (!name) err('name', 'required')
  else if (name.length > MKT_LIMITS.name) err('name', 'too_long')

  const slug = typeof r.slug === 'string' && r.slug.trim() ? r.slug.trim().toLowerCase() : slugify(name)
  if (!SLUG_RE.test(slug)) err('slug', 'invalid')

  const version = typeof r.version === 'string' && r.version.trim() ? r.version.trim() : '1.0.0'
  if (!VERSION_RE.test(version)) err('version', 'invalid')

  const kind = (MKT_KINDS as readonly string[]).includes(String(r.kind)) ? r.kind as MktKind : null
  if (!kind) err('kind', 'invalid')
  const category = (MKT_CATEGORIES as readonly string[]).includes(String(r.category)) ? r.category as MktCategory : null
  if (!category) err('category', 'invalid')

  const tagline = langText(r.tagline, MKT_LIMITS.tagline)
  if (!tagline) err('tagline', 'too_long')
  else if (!tagline.en) err('tagline', 'required')
  const description = langText(r.description, MKT_LIMITS.description)
  if (!description) err('description', 'too_long')
  else if (!description.en) err('description', 'required')

  let pricing: MktPricing = { model: 'free' }
  const p = (r.pricing && typeof r.pricing === 'object' ? r.pricing : { model: 'free' }) as Record<string, unknown>
  if (p.model === 'one_time') {
    const amount = Math.round(Number(p.amount) * 100) / 100
    const currency = String(p.currency || 'USD').toUpperCase()
    if (!Number.isFinite(amount) || amount < MKT_LIMITS.priceMin || amount > MKT_LIMITS.priceMax) err('pricing.amount', 'invalid')
    if (!isCurrencyCode(currency)) err('pricing.currency', 'invalid')
    pricing = { model: 'one_time', amount, currency }
  } else if (p.model !== 'free') err('pricing.model', 'invalid')

  const rawScopes = Array.isArray(r.scopes) ? r.scopes.map(String) : []
  if (r.scopes !== undefined && !Array.isArray(r.scopes)) err('scopes', 'invalid')
  const bad = rawScopes.filter(s => !(MKT_SCOPES as readonly string[]).includes(s))
  if (bad.length) err('scopes', 'unknown_scope')
  const scopes = MKT_SCOPES.filter(s => rawScopes.includes(s))

  let webhook: string | undefined
  if (r.install_webhook_url !== undefined && r.install_webhook_url !== null && r.install_webhook_url !== '') {
    const u = httpsUrl(r.install_webhook_url)
    if (!u) err('install_webhook_url', 'https_required')
    else webhook = u
  }
  if ((kind === 'integration' || kind === 'automation') && !webhook && !errors.some(e => e.field === 'install_webhook_url')) err('install_webhook_url', 'required')
  if ((kind === 'integration' || kind === 'automation') && !scopes.length && !bad.length) err('scopes', 'required')
  // Scopes are only handed over through the install webhook (token exchange).
  if (scopes.length && !webhook && kind === 'template') err('install_webhook_url', 'required_for_scopes')

  let template: MktManifest['template']
  if (kind === 'template') {
    const t = (r.template && typeof r.template === 'object' ? r.template : {}) as Record<string, unknown>
    const list = Array.isArray(t.quick_replies) ? t.quick_replies : []
    if (!list.length) err('template.quick_replies', 'required')
    if (list.length > MKT_LIMITS.quickReplies) err('template.quick_replies', 'too_many')
    const qrs: QuickReplyTemplate[] = []
    list.slice(0, MKT_LIMITS.quickReplies).forEach((q, i) => {
      const o = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
      const title = typeof o.title === 'string' ? o.title.trim() : ''
      const message = typeof o.message === 'string' ? o.message.trim() : ''
      const shortcut = typeof o.shortcut === 'string' && o.shortcut.trim() ? o.shortcut.trim() : undefined
      if (!title || title.length > MKT_LIMITS.qrTitle) err(`template.quick_replies.${i}.title`, title ? 'too_long' : 'required')
      if (!message || message.length > MKT_LIMITS.qrMessage) err(`template.quick_replies.${i}.message`, message ? 'too_long' : 'required')
      if (shortcut && !SHORTCUT_RE.test(shortcut)) err(`template.quick_replies.${i}.shortcut`, 'invalid')
      qrs.push({ title, message, ...(shortcut ? { shortcut } : {}) })
    })
    template = { quick_replies: qrs }
  }

  const support = typeof r.support_email === 'string' ? r.support_email.trim() : ''
  if (!EMAIL_RE.test(support)) err('support_email', support ? 'invalid' : 'required')

  const optUrl = (k: 'privacy_url' | 'website_url' | 'icon_url'): string | undefined => {
    if (r[k] === undefined || r[k] === null || r[k] === '') return undefined
    const u = httpsUrl(r[k])
    if (!u) err(k, 'https_required')
    return u || undefined
  }
  const privacy_url = optUrl('privacy_url')
  const website_url = optUrl('website_url')
  const icon_url = optUrl('icon_url')
  // Apps that receive account data must say how they handle it.
  if (scopes.length && !privacy_url && !errors.some(e => e.field === 'privacy_url')) err('privacy_url', 'required')

  if (errors.length || !kind || !category || !tagline || !description) return { ok: false, errors }
  return {
    ok: true,
    manifest: {
      name, slug, version, kind, category, tagline, description, pricing, scopes,
      ...(webhook ? { install_webhook_url: webhook } : {}),
      ...(template ? { template } : {}),
      support_email: support,
      ...(privacy_url ? { privacy_url } : {}),
      ...(website_url ? { website_url } : {}),
      ...(icon_url ? { icon_url } : {}),
    },
  }
}

/** The consent the installer saw must list exactly the scopes the app asks for. */
export function consentMatches(requested: readonly string[], consented: unknown): boolean {
  if (!Array.isArray(consented)) return requested.length === 0
  const a = new Set(requested.map(String))
  const b = new Set(consented.map(String))
  if (a.size !== b.size) return false
  for (const s of Array.from(a)) if (!b.has(s)) return false
  return true
}

export function localized(text: LangText | null | undefined, lang: string): string {
  if (!text) return ''
  return text[lang as MktLang] || text.en || Object.values(text).find(Boolean) || ''
}

// ── Admin sandbox review checklist ───────────────────────────────────────────
export const REVIEW_CHECKLIST = [
  'manifest_complete',     // name, descriptions, category and pricing describe the app accurately
  'scopes_minimal',        // every requested scope is needed for what the app does
  'webhook_sandbox_ok',    // the signed sandbox ping reached the install webhook (2xx)
  'privacy_and_support',   // privacy policy and support contact work
  'no_external_payment',   // no payment collected outside the marketplace for this listing
  'template_content_safe', // template texts are accurate, non-spammy and allowed by WhatsApp policy
] as const
export type ReviewItem = (typeof REVIEW_CHECKLIST)[number]

/** The checklist items that apply to an app. */
export function checklistFor(app: { kind: MktKind; install_webhook_url?: string | null }): ReviewItem[] {
  return REVIEW_CHECKLIST.filter(i => {
    if (i === 'webhook_sandbox_ok') return !!app.install_webhook_url
    if (i === 'template_content_safe') return app.kind === 'template'
    return true
  })
}

export function sanitizeChecklist(raw: unknown): Partial<Record<ReviewItem, boolean>> {
  const out: Partial<Record<ReviewItem, boolean>> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const i of REVIEW_CHECKLIST) if ((raw as Record<string, unknown>)[i] === true) out[i] = true
  return out
}

export function checklistComplete(app: { kind: MktKind; install_webhook_url?: string | null }, checklist: unknown): boolean {
  const c = sanitizeChecklist(checklist)
  return checklistFor(app).every(i => c[i] === true)
}

// ── Ratings / revenue ────────────────────────────────────────────────────────
export function aggregateRatings(ratings: readonly number[]): { avg: number; count: number } {
  const valid = ratings.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 5)
  if (!valid.length) return { avg: 0, count: 0 }
  return { avg: Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 100) / 100, count: valid.length }
}

/** Splits a payment: the platform keeps `sharePct` %, the partner gets the rest (cents exact). */
export function revenueSplit(gross: number, sharePct: number): { gross: number; platform: number; partner: number } {
  const g = Math.round((Number(gross) || 0) * 100)
  const pct = Math.min(100, Math.max(0, Number(sharePct) || 0))
  const platform = Math.round(g * pct / 100)
  return { gross: g / 100, platform: platform / 100, partner: (g - platform) / 100 }
}

export function isValidRating(v: unknown): v is number {
  return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5
}
