// Admin email broadcasts: content validation + rendering, audience
// resolution, unsubscribe tokens and the resumable chunked sender.
// Server-side only. Used by pages/api/admin/email-broadcasts.ts and
// pages/api/email/unsubscribe.ts. Schema: supabase/migrations/039_email_broadcasts.sql.
import { createHmac } from 'crypto'
import { supabaseAdmin } from './supabase'
import { emailDir, emailTemplate, platformBrand, sendEmail } from './email'
import type { EmailBrand } from './email'
import { RELEASE } from './whats-new/release'
import { releaseEmailHtml, releaseEmailText } from './whats-new/email'
import { escapeHtml, getJwtSecret, safeEqual } from './security'
import { getSetting, settingObject } from './settings'
import { planCodeOf, planRefs } from './plan-codes'

type DB = ReturnType<typeof supabaseAdmin>

export const BROADCAST_LANGS = ['en', 'ar', 'fr', 'tr'] as const
export type BroadcastLang = (typeof BROADCAST_LANGS)[number]
const isLang = (v: unknown): v is BroadcastLang => typeof v === 'string' && (BROADCAST_LANGS as readonly string[]).includes(v)

export const MIGRATION_MESSAGE = 'Email broadcasts need migration 039_email_broadcasts.sql. Run it in the Supabase SQL editor.'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/
export const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/

const SUBJECT_MAX = 200
const BODY_MAX = 20000
const LABEL_MAX = 60
const URL_MAX = 2000

// ── Content ──────────────────────────────────────────────────────────────────

export interface BroadcastContent {
  /** Filled languages only. */
  subject: Partial<Record<BroadcastLang, string>>
  body: Partial<Record<BroadcastLang, string>>
  button: { url: string; label: Partial<Record<BroadcastLang, string>> } | null
  /** The "What's new" design with the features of this release (lib/whats-new/release.ts). */
  release?: string
}

/** Stored shape of email_broadcasts.body: the texts per language + the optional button. */
export type StoredBody = Partial<Record<BroadcastLang, string>> & { button?: BroadcastContent['button']; release?: string }

export function contentToStored(c: BroadcastContent): { subject: Record<string, string>; body: StoredBody } {
  return { subject: { ...c.subject } as Record<string, string>, body: { ...c.body, ...(c.button ? { button: c.button } : {}), ...(c.release ? { release: c.release } : {}) } }
}

export function contentFromStored(subject: unknown, body: unknown): BroadcastContent {
  const s = (subject && typeof subject === 'object' ? subject : {}) as Record<string, unknown>
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const out: BroadcastContent = { subject: {}, body: {}, button: null }
  for (const l of BROADCAST_LANGS) {
    if (typeof s[l] === 'string' && s[l]) out.subject[l] = s[l] as string
    if (typeof b[l] === 'string' && b[l]) out.body[l] = b[l] as string
  }
  if (b.release === RELEASE.id) out.release = RELEASE.id
  const btn = b.button as { url?: unknown; label?: Record<string, unknown> } | undefined
  if (btn && typeof btn.url === 'string' && /^https:\/\//i.test(btn.url)) {
    const label: Partial<Record<BroadcastLang, string>> = {}
    for (const l of BROADCAST_LANGS) if (typeof btn.label?.[l] === 'string' && btn.label[l]) label[l] = btn.label[l] as string
    out.button = { url: btn.url, label }
  }
  return out
}

/** Languages with both a subject and a body. */
export function filledLangs(c: BroadcastContent): BroadcastLang[] {
  return BROADCAST_LANGS.filter(l => !!c.subject[l] && !!c.body[l])
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Validates client input. Returns the normalised content or an English error message. */
export function parseContent(input: unknown): { content: BroadcastContent } | { error: string } {
  if (!input || typeof input !== 'object') return { error: 'Content is required' }
  const raw = input as { subject?: Record<string, unknown>; body?: Record<string, unknown>; button?: { url?: unknown; label?: Record<string, unknown> } | null; release?: unknown }
  const content: BroadcastContent = { subject: {}, body: {}, button: null }
  for (const l of BROADCAST_LANGS) {
    const subject = str(raw.subject?.[l]).replace(/[\r\n]+/g, ' ').trim()
    const body = str(raw.body?.[l]).replace(/\r\n?/g, '\n').trim()
    if (!subject && !body) continue
    if (!subject || !body) return { error: `Subject and body are both required (${l})` }
    if (subject.length > SUBJECT_MAX || body.length > BODY_MAX) return { error: 'Value too long' }
    content.subject[l] = subject
    content.body[l] = body
  }
  if (!filledLangs(content).length) return { error: 'Write the email in at least one language' }
  if (raw.release === RELEASE.id) content.release = RELEASE.id
  const url = str(raw.button?.url).trim()
  if (url) {
    let ok = false
    try { ok = url.length <= URL_MAX && new URL(url).protocol === 'https:' } catch { ok = false }
    if (!ok) return { error: 'Must be a valid https:// URL' }
    const label: Partial<Record<BroadcastLang, string>> = {}
    for (const l of BROADCAST_LANGS) {
      const v = str(raw.button?.label?.[l]).replace(/[\r\n]+/g, ' ').trim()
      if (v.length > LABEL_MAX) return { error: 'Value too long' }
      if (v) label[l] = v
    }
    content.button = { url, label }
  }
  return { content }
}

// ── Rendering ────────────────────────────────────────────────────────────────

export interface RecipientVars { name: string; email: string; plan: string }

const EMAIL_TEXT: Record<BroadcastLang, { reason: string; unsubscribe: string; learnMore: string; free: string }> = {
  en: { reason: 'You are receiving this email because you have a {brand} account.', unsubscribe: 'Unsubscribe from these emails', learnMore: 'Learn more', free: 'Free' },
  ar: { reason: 'تصلك هذه الرسالة لأن لديك حسابًا على {brand}.', unsubscribe: 'إلغاء الاشتراك في هذه الرسائل', learnMore: 'اعرف المزيد', free: 'مجانية' },
  fr: { reason: 'Vous recevez cet e-mail car vous avez un compte {brand}.', unsubscribe: 'Se désabonner de ces e-mails', learnMore: 'En savoir plus', free: 'Gratuit' },
  tr: { reason: 'Bu e-postayı {brand} hesabınız olduğu için alıyorsunuz.', unsubscribe: 'Bu e-postaların aboneliğinden çık', learnMore: 'Daha fazla bilgi', free: 'Ücretsiz' },
}

export const freePlanName = (lang: BroadcastLang) => EMAIL_TEXT[lang].free

/** Language version for a recipient: theirs if written, else English, else the first written one. */
export function pickLang(c: BroadcastContent, userLang: unknown): BroadcastLang {
  const filled = filledLangs(c)
  if (isLang(userLang) && filled.includes(userLang)) return userLang
  if (filled.includes('en')) return 'en'
  return filled[0] || 'en'
}

const VAR_RE = /\{\{\s*(name|email|plan)\s*\}\}/g
const subVars = (s: string, vars: RecipientVars, map: (v: string) => string) =>
  s.replace(VAR_RE, (_m, k: keyof RecipientVars) => map(vars[k] || ''))

const P_STYLE = 'margin:0 0 16px;color:#334155;font-size:15px;line-height:1.65'
const A_STYLE = 'color:#0f766e;text-decoration:underline'

/**
 * Body text → HTML. Supports paragraphs (blank line), line breaks, **bold**,
 * [label](https://url) and bare http(s) URLs. Everything else is escaped: no
 * raw HTML from the client ever reaches the email. Variables are substituted
 * after the markup is built, HTML-escaped, so a user's name cannot inject
 * markup or links.
 */
export function renderBodyHtml(text: string, vars: RecipientVars, lang: BroadcastLang = 'en'): string {
  const font = emailDir(lang).font
  const paragraphs = text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
  return paragraphs.map(p => {
    let h = escapeHtml(p)
    h = h.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    h = h.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)<]+)\)|(https?:\/\/[^\s<]+[^\s<.,;:!?'")\]])/g,
      (_m, label: string | undefined, url: string | undefined, bare: string | undefined) => {
        const href = url || bare || ''
        return `<a href="${href}" style="${A_STYLE}" target="_blank" rel="noopener">${label || bare}</a>`
      })
    h = h.replace(/\n/g, '<br>')
    h = subVars(h, vars, escapeHtml)
    return `<p class="em-text" style="${P_STYLE};font-family:${font}">${h}</p>`
  }).join('\n')
}

/** Plain-text alternative (for clients that do not show HTML). */
export function renderBodyText(text: string, vars: RecipientVars): string {
  const plain = text
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)')
  return subVars(plain, vars, v => v)
}

export interface Brand { name: string; color: string; mail?: EmailBrand }

export async function getBrand(): Promise<Brand> {
  const s = settingObject(await getSetting('brand_settings', null))
  const color = typeof s.brand_color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(s.brand_color) ? s.brand_color : '#00D46A'
  const mail = await platformBrand()
  return { name: mail.name, color, mail }
}

export const appBaseUrl = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/+$/, '')

export interface RenderedEmail { lang: BroadcastLang; subject: string; html: string; text: string }

export function renderEmail(c: BroadcastContent, lang: BroadcastLang, vars: RecipientVars, brand: Brand, unsubscribeUrl: string | null): RenderedEmail {
  const L = filledLangs(c).includes(lang) ? lang : pickLang(c, lang)
  const tx = EMAIL_TEXT[L]
  const rtl = L === 'ar'
  const subject = subVars(c.subject[L] || '', vars, v => v).replace(/[\r\n]+/g, ' ').slice(0, 250)
  const body = c.body[L] || ''
  const btnLabel = c.button ? (c.button.label[L] || c.button.label.en || tx.learnMore) : ''
  const button = c.button
    ? `<p style="margin:8px 0 24px"><a href="${escapeHtml(c.button.url)}" target="_blank" rel="noopener" style="display:inline-block;background:${brand.color};color:#000;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px">${escapeHtml(subVars(btnLabel, vars, v => v))}</a></p>`
    : ''
  if (c.release && brand.mail) {
    const label = subVars(btnLabel, vars, v => v)
    const html = releaseEmailHtml({ lang: L, brand: brand.mail, subject, introHtml: renderBodyHtml(body, vars, L), button: c.button ? { url: c.button.url, label } : null, stopUrl: unsubscribeUrl })
    const text = [renderBodyText(body, vars), releaseEmailText(L, brand.name), c.button ? `${label}: ${c.button.url}` : '',
      `--\n${tx.reason.replace('{brand}', brand.name)}${unsubscribeUrl ? `\n${tx.unsubscribe}: ${unsubscribeUrl}` : ''}`].filter(Boolean).join('\n\n')
    return { lang: L, subject, html, text }
  }
  const reason = escapeHtml(tx.reason.replace('{brand}', brand.name))
  const unsub = unsubscribeUrl
    ? ` <a href="${escapeHtml(unsubscribeUrl)}" style="color:#6b7280;text-decoration:underline">${escapeHtml(tx.unsubscribe)}</a>`
    : ''
  const content = `<div dir="${rtl ? 'rtl' : 'ltr'}" lang="${L}" style="text-align:${rtl ? 'right' : 'left'}">
${renderBodyHtml(body, vars, L)}
${button}
<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.6;color:#9ca3af">${reason}${unsub}</p>
</div>`
  let html = emailTemplate(content, brand.name, brand.color)
  if (rtl) html = html.replace(/<html(?=[\s>])/i, '<html dir="rtl" lang="ar"')
  const textParts = [renderBodyText(body, vars)]
  if (c.button) textParts.push(`${subVars(btnLabel, vars, v => v)}: ${c.button.url}`)
  textParts.push(`--\n${tx.reason.replace('{brand}', brand.name)}${unsubscribeUrl ? `\n${tx.unsubscribe}: ${unsubscribeUrl}` : ''}`)
  return { lang: L, subject, html, text: textParts.join('\n\n') }
}

// ── Unsubscribe tokens ───────────────────────────────────────────────────────
// HMAC-SHA256 of the user id with a key derived from the JWT secret, so the
// link cannot be forged for another account and never expires.

const UNSUB_LABEL = 'wabek-email-unsubscribe-v1'

export function unsubscribeSignature(userId: string): string | null {
  const secret = getJwtSecret()
  if (!secret) return null
  return createHmac('sha256', secret).update(`${UNSUB_LABEL}:${userId}`).digest('base64url')
}

export function verifyUnsubscribe(userId: unknown, sig: unknown): boolean {
  if (typeof userId !== 'string' || !UUID.test(userId)) return false
  const expected = unsubscribeSignature(userId)
  return !!expected && safeEqual(sig, expected)
}

export function unsubscribeUrl(userId: string, lang: BroadcastLang): string | null {
  const sig = unsubscribeSignature(userId)
  if (!sig) return null
  return `${appBaseUrl()}/api/email/unsubscribe?u=${encodeURIComponent(userId)}&s=${encodeURIComponent(sig)}&l=${lang}`
}

// ── Audience ─────────────────────────────────────────────────────────────────

export const SEGMENTS = ['all', 'paying', 'trial', 'expiring', 'expired'] as const
export type Segment = (typeof SEGMENTS)[number]
export const SOURCES = ['any', 'stripe', 'apple', 'google', 'reseller', 'manual'] as const
export type PaySource = (typeof SOURCES)[number]
export const AUDIENCE_LANGS = ['en', 'ar', 'fr', 'tr'] as const

/**
 * Who receives a broadcast. All filters are combined (AND). Always excluded:
 * suspended accounts (is_active = false) and users who unsubscribed
 * (marketing_opt_out = true). Team members (sub_account_of set) are excluded
 * unless include_team_members is true. Emails are de-duplicated.
 */
export interface Audience {
  /** all = every active account · paying = active/past_due subscription, billed by a store, Stripe, a reseller or support ·
   *  trial = running platform trial or trialing subscription · expiring = plan ends within N days and does not renew by itself ·
   *  expired = back on Free after a paid plan or trial (users.plan_ended_at, migration 500) */
  segment: Segment
  source: PaySource          // segment = paying
  expiring_days: number      // segment = expiring (1–365)
  plans: string[]            // plan ids and/or 'free' (the Free plan or no plan); empty = any plan
  languages: string[]        // users.language (NULL counts as en); empty = any
  signup_from: string | null // YYYY-MM-DD (inclusive)
  signup_to: string | null   // YYYY-MM-DD (inclusive)
  include_team_members: boolean
}

export function parseAudience(input: unknown): { audience: Audience } | { error: string } {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const segment = (raw.segment ?? 'all') as Segment
  if (!SEGMENTS.includes(segment)) return { error: 'Invalid audience' }
  const source = (raw.source ?? 'any') as PaySource
  if (!SOURCES.includes(source)) return { error: 'Invalid audience' }
  const days = Math.round(Number(raw.expiring_days ?? 7))
  if (!Number.isFinite(days) || days < 1 || days > 365) return { error: 'Invalid audience' }
  const plans = Array.isArray(raw.plans) ? raw.plans.map(String) : []
  if (plans.length > 100 || plans.some(p => p !== 'free' && !UUID.test(p))) return { error: 'Invalid audience' }
  const languages = Array.isArray(raw.languages) ? raw.languages.map(String) : []
  if (languages.some(l => !(AUDIENCE_LANGS as readonly string[]).includes(l))) return { error: 'Invalid audience' }
  const date = (v: unknown) => (typeof v === 'string' && DATE.test(v) && !isNaN(Date.parse(v)) ? v : null)
  const signup_from = date(raw.signup_from)
  const signup_to = date(raw.signup_to)
  if ((raw.signup_from && !signup_from) || (raw.signup_to && !signup_to)) return { error: 'Invalid audience' }
  if (signup_from && signup_to && signup_from > signup_to) return { error: 'Invalid audience' }
  return {
    audience: {
      segment, source, expiring_days: days,
      plans: Array.from(new Set(plans)), languages: Array.from(new Set(languages)),
      signup_from, signup_to, include_team_members: raw.include_team_members === true,
    },
  }
}

export interface Recipient {
  id: string
  email: string
  name: string
  language: string
  plan_id: string | null
  plan_name: string | null
}

interface UserRow {
  id: string; email: string | null; name: string | null; language: string | null
  plan_id: string | null
}

/** Loaded once per request: plan names, the subscription-based user sets, schema support. */
export interface AudienceContext {
  planNames: Map<string, string>
  subUsers: Set<string> | null
  /** Subscriptions that renew by themselves (segment = expiring). */
  renewing: Set<string> | null
  freePlans: Set<string>
  optOutSupported: boolean
}

export function isMissingRelation(err: { code?: string; message?: string } | null | undefined, name: string): boolean {
  if (!err) return false
  const msg = String(err.message || '')
  if (!msg.includes(name)) return false
  return ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(String(err.code || '')) || /does not exist|schema cache|could not find/i.test(msg)
}

export class AudienceError extends Error {}

const PAGE = 1000

export async function loadAudienceContext(db: DB, a: Audience): Promise<AudienceContext> {
  const planNames = new Map<string, string>()
  const freePlans = new Set<string>()
  try {
    for (const p of await planRefs(db)) {
      planNames.set(String(p.id), String(p.name || ''))
      if (planCodeOf(p) === 'free') freePlans.add(String(p.id))
    }
  } catch (e) { throw new AudienceError(`plans: ${(e as Error)?.message}`) }

  // Every page of the user ids of a query on a table with an id.
  const userIds = async (table: string, page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, into: Set<string>) => {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await page(from, from + PAGE - 1)
      if (error) throw new AudienceError(`${table}: ${error.message}`)
      const rows = (data || []) as { user_id: string | null }[]
      for (const r of rows) if (r.user_id) into.add(String(r.user_id))
      if (rows.length < PAGE) return
    }
  }
  const nowIso = new Date().toISOString()
  let subUsers: Set<string> | null = null
  let renewing: Set<string> | null = null
  if (a.segment === 'paying') {
    subUsers = new Set()
    await userIds('subscriptions', (from, to) => {
      let q = db.from('subscriptions').select('user_id').in('status', ['active', 'past_due'])
      if (a.source === 'manual') q = q.not('manual_payment_id', 'is', null)
      else if (a.source === 'apple') q = q.like('stripe_subscription_id', 'apple:%')
      else if (a.source === 'google') q = q.like('stripe_subscription_id', 'google:%')
      else if (a.source === 'reseller') q = q.like('stripe_subscription_id', 'rs:%')
      else if (a.source === 'stripe') q = q.like('stripe_subscription_id', 'sub_%')
      else q = q.or('stripe_subscription_id.not.is.null,manual_payment_id.not.is.null')
      return q.order('id', { ascending: true }).range(from, to)
    }, subUsers)
  } else if (a.segment === 'trial') {
    subUsers = new Set()
    await userIds('platform_trials', (from, to) => db.from('platform_trials').select('user_id').eq('status', 'active').gt('ends_at', nowIso).order('id', { ascending: true }).range(from, to), subUsers)
    await userIds('subscriptions', (from, to) => db.from('subscriptions').select('user_id').eq('status', 'trialing').order('id', { ascending: true }).range(from, to), subUsers)
  } else if (a.segment === 'expiring') {
    renewing = new Set()
    await userIds('subscriptions', (from, to) => db.from('subscriptions').select('user_id').in('status', ['active', 'trialing'])
      .not('stripe_subscription_id', 'is', null).not('cancel_at_period_end', 'is', true).order('id', { ascending: true }).range(from, to), renewing)
  }

  const { error: colErr } = await db.from('users').select('marketing_opt_out').limit(1)
  if (colErr && !isMissingRelation(colErr, 'marketing_opt_out')) throw new AudienceError(`users: ${colErr.message}`)
  return { planNames, subUsers, renewing, freePlans, optOutSupported: !colErr }
}

function matches(u: UserRow, a: Audience, ctx: AudienceContext): boolean {
  if (!u.email || !u.email.includes('@')) return false
  if ((a.segment === 'paying' || a.segment === 'trial') && !ctx.subUsers?.has(u.id)) return false
  if (a.segment === 'expiring' && ctx.renewing?.has(u.id)) return false
  if (a.plans.length) {
    const free = !u.plan_id || ctx.freePlans.has(u.plan_id)
    if (!(free && a.plans.includes('free')) && !(u.plan_id && a.plans.includes(u.plan_id))) return false
  }
  if (a.languages.length && !a.languages.includes(u.language || 'en')) return false
  return true
}

/**
 * Scans users ordered by id (after `afterId`) and returns up to `max` matching
 * recipients. `exhausted` = the scan reached the last user. Emails are
 * de-duplicated (case-insensitively) within the result.
 */
export async function scanRecipients(
  db: DB, a: Audience, ctx: AudienceContext,
  opts: { afterId?: string | null; max?: number; seen?: Set<string> } = {},
): Promise<{ recipients: Recipient[]; exhausted: boolean }> {
  const max = opts.max ?? Infinity
  const seen = opts.seen ?? new Set<string>()
  const out: Recipient[] = []
  const now = Date.now()
  let after = opts.afterId || null
  for (;;) {
    let q = db.from('users')
      .select('id, email, name, language, plan_id')
      .not('is_active', 'is', false)
      .order('id', { ascending: true })
      .limit(PAGE)
    if (after) q = q.gt('id', after)
    if (ctx.optOutSupported) q = q.not('marketing_opt_out', 'is', true)
    if (!a.include_team_members) q = q.is('sub_account_of', null)
    if (a.signup_from) q = q.gte('created_at', `${a.signup_from}T00:00:00.000Z`)
    if (a.signup_to) q = q.lte('created_at', `${a.signup_to}T23:59:59.999Z`)
    if (a.segment === 'expiring') {
      q = q.not('plan_id', 'is', null)
        .gte('plan_expires_at', new Date(now).toISOString())
        .lte('plan_expires_at', new Date(now + a.expiring_days * 86400000).toISOString())
    } else if (a.segment === 'expired') {
      q = q.or(`plan_ended_at.not.is.null,plan_expires_at.lt.${new Date(now).toISOString()}`)
    }
    const { data, error } = await q
    if (error) throw new AudienceError(`users: ${error.message}`)
    const rows = (data || []) as UserRow[]
    for (const u of rows) {
      if (!matches(u, a, ctx)) continue
      const email = String(u.email).trim().toLowerCase()
      if (seen.has(email)) continue
      seen.add(email)
      out.push({
        id: u.id, email, name: String(u.name || '').trim(), language: u.language || 'en',
        plan_id: u.plan_id, plan_name: u.plan_id ? (ctx.planNames.get(u.plan_id) || null) : null,
      })
      if (out.length >= max) {
        const isLast = rows.length < PAGE && u === rows[rows.length - 1]
        return { recipients: out, exhausted: isLast }
      }
    }
    if (rows.length < PAGE) return { recipients: out, exhausted: true }
    after = rows[rows.length - 1].id
  }
}

export function varsFor(r: Recipient, lang: BroadcastLang): RecipientVars {
  const fallbackName = r.name || r.email.split('@')[0]
  return { name: fallbackName, email: r.email, plan: r.plan_name || EMAIL_TEXT[lang].free }
}

// ── Sending (resumable) ──────────────────────────────────────────────────────

export const CHUNK_MAX = 200          // recipients per action=send / continue call
export const CHUNK_BUDGET_MS = 8000   // stop starting new waves after this
export const CONCURRENCY = 20         // emails in flight at once
const WAVE_DELAY_MS = 150
const SEND_TIMEOUT_MS = 20000
const LOCK_MS = 60000
const SMTP_FAILED = 'No email could be sent. Check the SMTP settings and send a test email.'

export const BROADCAST_COLUMNS = 'id, subject, body, audience, status, total, sent, failed, cursor_id, locked_until, created_by, created_at, started_at, finished_at, error'

export interface BroadcastRow {
  id: string
  subject: Record<string, string>
  body: StoredBody
  audience: Audience
  status: 'draft' | 'sending' | 'sent' | 'failed' | 'cancelled'
  total: number
  sent: number
  failed: number
  cursor_id: string | null
  locked_until: string | null
  created_by: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  error: string | null
}

/** What the admin page gets (no internal cursor / lock). */
export function publicBroadcast(r: BroadcastRow) {
  const { cursor_id: _cursor, locked_until: lockedUntil, ...rest } = r
  void _cursor
  return { ...rest, busy: !!lockedUntil && Date.parse(lockedUntil) > Date.now() }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function sendOne(to: string, mail: RenderedEmail): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text }),
      new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), SEND_TIMEOUT_MS) }),
    ])
  } catch {
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export type ChunkResult =
  | { kind: 'done' | 'progress'; row: BroadcastRow }
  | { kind: 'busy' | 'not_sending'; row: BroadcastRow }

/**
 * Sends the next chunk of a broadcast that is `sending`: takes a short lock on
 * the row (so two tabs cannot send the same chunk twice), resolves the next
 * recipients after `cursor_id`, sends them personalised in waves of
 * CONCURRENCY until CHUNK_MAX recipients or CHUNK_BUDGET_MS, and saves
 * sent / failed / cursor_id after every wave (a killed function loses at most
 * one wave of progress). Marks the broadcast `sent` when the scan is done.
 */
export async function processChunk(db: DB, id: string): Promise<ChunkResult> {
  const started = Date.now()
  const nowIso = new Date().toISOString()
  const { data: locked, error: lockErr } = await db.from('email_broadcasts')
    .update({ locked_until: new Date(started + LOCK_MS).toISOString() })
    .eq('id', id).eq('status', 'sending')
    .or(`locked_until.is.null,locked_until.lt."${nowIso}"`)
    .select(BROADCAST_COLUMNS)
  if (lockErr) throw new Error(`lock: ${lockErr.message}`)
  if (!locked || !locked.length) {
    const { data: cur, error } = await db.from('email_broadcasts').select(BROADCAST_COLUMNS).eq('id', id).maybeSingle()
    if (error) throw new Error(`load: ${error.message}`)
    if (!cur) throw new Error('not_found')
    const row = cur as unknown as BroadcastRow
    return { kind: row.status === 'sending' ? 'busy' : 'not_sending', row }
  }
  let row = locked[0] as unknown as BroadcastRow
  const content = contentFromStored(row.subject, row.body)
  const parsed = parseAudience(row.audience)
  const save = async (patch: Partial<BroadcastRow>, onlyIfSending = false) => {
    let q = db.from('email_broadcasts').update(patch).eq('id', id)
    if (onlyIfSending) q = q.eq('status', 'sending')
    const { data, error } = await q.select(BROADCAST_COLUMNS)
    if (error) throw new Error(`save: ${error.message}`)
    if (data && data[0]) row = data[0] as unknown as BroadcastRow
  }

  if ('error' in parsed || !filledLangs(content).length) {
    await save({ status: 'failed', error: 'Invalid broadcast content or audience', finished_at: new Date().toISOString(), locked_until: null }, true)
    return { kind: 'done', row }
  }

  const audience = parsed.audience
  const ctx = await loadAudienceContext(db, audience)
  const { recipients, exhausted } = await scanRecipients(db, audience, ctx, { afterId: row.cursor_id, max: CHUNK_MAX })
  const brand = await getBrand()

  let sent = row.sent || 0
  let failed = row.failed || 0
  let cursor = row.cursor_id
  let processed = 0
  for (let i = 0; i < recipients.length; i += CONCURRENCY) {
    if (Date.now() - started > CHUNK_BUDGET_MS) break
    // Stop early when the admin cancelled meanwhile.
    if (i > 0) {
      const { data: st } = await db.from('email_broadcasts').select('status').eq('id', id).maybeSingle()
      if (st && st.status !== 'sending') break
    }
    const wave = recipients.slice(i, i + CONCURRENCY)
    const results = await Promise.all(wave.map(r => {
      const lang = pickLang(content, r.language)
      const mail = renderEmail(content, lang, varsFor(r, lang), brand, unsubscribeUrl(r.id, lang))
      return sendOne(r.email, mail)
    }))
    for (const ok of results) { if (ok) sent++; else failed++ }
    processed += wave.length
    cursor = wave[wave.length - 1].id
    await save({ sent, failed, cursor_id: cursor })
    if (sent === 0 && failed >= 10) break // SMTP is down: stop instead of failing everyone
    if (i + CONCURRENCY < recipients.length) await sleep(WAVE_DELAY_MS)
  }

  const done = processed === recipients.length && exhausted
  const smtpDown = sent === 0 && failed > 0 && (failed >= 10 || done)
  if (smtpDown) {
    await save({ status: 'failed', error: SMTP_FAILED, finished_at: new Date().toISOString(), locked_until: null }, true)
    return { kind: 'done', row }
  }
  if (done) {
    await save({ status: 'sent', finished_at: new Date().toISOString(), locked_until: null, total: Math.max(row.total || 0, sent + failed) }, true)
    return { kind: 'done', row }
  }
  await save({ locked_until: null })
  return { kind: row.status === 'sending' ? 'progress' : 'done', row }
}
