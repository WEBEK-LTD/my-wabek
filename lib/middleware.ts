import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { monthStartInTz } from './tz-dates'
import { pickPlan, planRefs } from './plan-codes'
import { BUILTIN_FREE_PLAN } from './plan-fields'
import { planLimitValue, subAccountLimitValue } from './plan-limits'

// ── Rate Limiter ──────────────────────────────────────────────────────────────
// Serverless-safe: Upstash Redis REST (if configured) → Supabase
// `rate_limit_hit()` (migration 027) → per-instance in-memory map as a last
// resort (also used if the shared stores are unreachable).
const rateLimitStore = new Map<string, { count: number; resetAt: number }>()

interface RateLimitConfig { maxRequests: number; windowMs: number }

function memoryHit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  const existing = rateLimitStore.get(key)
  if (!existing || existing.resetAt < now) {
    rateLimitStore.set(key, { count: 1, resetAt: now + windowMs })
    if (rateLimitStore.size > 10000) {
      rateLimitStore.forEach((v, k) => { if (v.resetAt < now) rateLimitStore.delete(k) })
    }
    return true
  }
  existing.count++
  return existing.count <= max
}

async function upstashHit(key: string, max: number, windowSec: number): Promise<boolean | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return null
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 2000)
    const r = await fetch(`${url.replace(/\/$/, '')}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([
        ['INCR', key],
        ['EXPIRE', key, String(windowSec), 'NX'],
      ]),
      signal: ctrl.signal,
    }).finally(() => clearTimeout(t))
    if (!r.ok) return null
    const out = await r.json() as { result?: unknown; error?: string }[]
    const count = Number(out?.[0]?.result)
    if (!Number.isFinite(count)) return null
    return count <= max
  } catch {
    return null
  }
}

// When rate_limit_hit() / rate_limits (migration 027) do not exist yet, skip
// the DB for a while instead of paying a failing round trip on every request.
let _rlDbMissingUntil = 0

async function supabaseHit(key: string, max: number, windowSec: number): Promise<boolean | null> {
  if (_rlDbMissingUntil > Date.now()) return null
  try {
    const { data, error } = await supabaseAdmin().rpc('rate_limit_hit', {
      p_key: key, p_max: max, p_window_seconds: windowSec,
    })
    if (error) {
      if (isMissingDbObject(error)) {
        warnMissingOnce('rate_limit_hit()', error)
        _rlDbMissingUntil = Date.now() + 5 * 60 * 1000
      }
      return null
    }
    if (typeof data !== 'boolean') return null
    return data
  } catch {
    return null
  }
}

/** Count one hit against `key`. Returns true while the caller is within the limit. */
export async function hitRateLimit(key: string, max: number, windowSeconds: number): Promise<boolean> {
  const k = `rl:${key}`.slice(0, 512)
  const win = Math.max(1, Math.round(windowSeconds))
  const viaUpstash = await upstashHit(k, max, win)
  if (viaUpstash !== null) return viaUpstash
  const viaDb = await supabaseHit(k, max, win)
  if (viaDb !== null) return viaDb
  return memoryHit(k, max, win * 1000)
}

/** Forget every hit counted against `key` (all stores; best-effort). */
export async function clearRateLimit(key: string): Promise<void> {
  const k = `rl:${key}`.slice(0, 512)
  rateLimitStore.delete(k)
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (url && token) {
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 2000)
      const r = await fetch(`${url.replace(/\/$/, '')}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([['DEL', k]]),
        signal: ctrl.signal,
      }).finally(() => clearTimeout(t))
      if (r.ok) return
    } catch { /* fall through to the DB store */ }
  }
  if (_rlDbMissingUntil > Date.now()) return
  try {
    const { error } = await supabaseAdmin().from('rate_limits').delete().eq('key', k)
    if (error && isMissingDbObject(error)) _rlDbMissingUntil = Date.now() + 5 * 60 * 1000
  } catch { /* best-effort */ }
}

function routeKey(req: NextApiRequest): string {
  return (req.url || '').split('?')[0].split('#')[0]
}

/** Async, shared-store rate limiter keyed by client IP + route path (no query string). */
export function rateLimitAsync(config: RateLimitConfig) {
  return async (req: NextApiRequest, res: NextApiResponse): Promise<boolean> => {
    const windowSec = Math.ceil(config.windowMs / 1000)
    const ok = await hitRateLimit(`${getClientIp(req)}:${routeKey(req)}`, config.maxRequests, windowSec)
    if (!ok) {
      res.setHeader('Retry-After', String(windowSec))
      res.status(429).json({ error: 'Too many requests', code: 'rate_limited', retryAfter: windowSec })
      return false
    }
    return true
  }
}

/**
 * Async limiter keyed by an explicit identity (e.g. the API key id) instead
 * of the client IP. Sets `Retry-After` and returns 429 with code `rate_limited`.
 */
export async function rateLimitByKey(
  res: NextApiResponse,
  key: string,
  config: RateLimitConfig
): Promise<boolean> {
  const windowSec = Math.ceil(config.windowMs / 1000)
  const ok = await hitRateLimit(key, config.maxRequests, windowSec)
  if (!ok) {
    res.setHeader('Retry-After', String(windowSec))
    res.status(429).json({ error: 'Too many requests', code: 'rate_limited', retryAfter: windowSec })
    return false
  }
  return true
}

export const authRateLimitAsync = rateLimitAsync({ maxRequests: 10, windowMs: 60 * 1000 })
export const apiRateLimitAsync  = rateLimitAsync({ maxRequests: 100, windowMs: 60 * 1000 })

/**
 * Legacy synchronous limiter (in-memory, per serverless instance). Kept for
 * call sites that have not moved to `rateLimitAsync` yet.
 */
export function rateLimit(config: RateLimitConfig) {
  return (req: NextApiRequest, res: NextApiResponse): boolean => {
    const key = `${getClientIp(req)}:${routeKey(req)}`
    if (!memoryHit(key, config.maxRequests, config.windowMs)) {
      const existing = rateLimitStore.get(key)
      const retryAfter = Math.max(1, Math.ceil(((existing?.resetAt || Date.now()) - Date.now()) / 1000))
      res.setHeader('Retry-After', String(retryAfter))
      res.status(429).json({ error: 'Too many requests', code: 'rate_limited', retryAfter })
      return false
    }
    return true
  }
}

export const authRateLimit = rateLimit({ maxRequests: 10, windowMs: 60 * 1000 })
export const apiRateLimit  = rateLimit({ maxRequests: 100, windowMs: 60 * 1000 })

// ── Logging ───────────────────────────────────────────────────────────────────
export async function logAction(params: {
  userId?: string; action: string; resource?: string
  resourceId?: string; details?: Record<string, unknown>; ipAddress?: string
}) {
  try {
    await supabaseAdmin().from('system_logs').insert({
      user_id:     params.userId    || null,
      action:      params.action,
      resource:    params.resource  || null,
      resource_id: params.resourceId || null,
      details:     params.details   || null,
      ip_address:  params.ipAddress || null,
    })
  } catch { /* non-critical */ }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
// Netlify sets x-nf-client-connection-ip itself (not client-controllable);
// otherwise use the first x-forwarded-for entry, then the socket address.
export function getClientIp(req: NextApiRequest): string {
  const nf = req.headers['x-nf-client-connection-ip']
  if (typeof nf === 'string' && nf.trim()) return nf.trim()
  const xff = req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim()
  return xff || req.socket?.remoteAddress || 'unknown'
}

export function corsHeaders() {
  return {
    'Access-Control-Allow-Origin':  '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-API-Key',
  }
}

export function handleCors(req: NextApiRequest, res: NextApiResponse): boolean {
  Object.entries(corsHeaders()).forEach(([k, v]) => res.setHeader(k, v))
  if (req.method === 'OPTIONS') { res.status(200).end(); return true }
  return false
}

// ── Plan expiry ───────────────────────────────────────────────────────────────
// Same reading as /api/billing/plan-features:
//   plan_expires_at set      → expired when it is in the past
//   no plan_id               → trial logic (trial_ends_at in the past)
//   plan_id, no expiry date  → active (lifetime / manually assigned plan)
// A past trial_ends_at must NOT downgrade a paying user whose plan is valid.
export function isPlanExpired(
  user: { plan_id?: unknown; plan_expires_at?: string | null; trial_ends_at?: string | null } | null | undefined,
  now: Date = new Date()
): boolean {
  if (!user) return false
  if (user.plan_expires_at) return new Date(user.plan_expires_at) < now
  if (!user.plan_id) return !!user.trial_ends_at && new Date(user.trial_ends_at) < now
  return false
}

// ── Sub-accounts (client accounts created by an owner) ────────────────────────
// NOT team members (users.sub_account_of): a sub-account is a separate login
// with its own data. It has no plan of its own: features come from the
// owner's plan, limits from the sub_accounts row the owner set (max_*,
// -1 = unlimited, 0 = none). Nested sub-accounts / reselling / white-label /
// gift invites are never available to a sub-account.
export interface SubAccountLink {
  id: string
  ownerId: string
  isActive: boolean
  limits: { messages: number; contacts: number; instances: number; campaigns: number }
}

const SUB_LINK_TTL_MS = 30_000
const subLinkCache = new Map<string, { link: SubAccountLink | null; exp: number }>()

const intOr = (v: unknown, def: number): number => {
  if (v === undefined || v === null || v === '') return def
  const n = parseInt(String(v), 10)
  return Number.isFinite(n) ? n : def
}

/** The sub_accounts row whose user is `userId` (null when it is a normal account). Never throws. */
export async function getSubAccountLink(userId: string): Promise<SubAccountLink | null> {
  if (!userId) return null
  const now = Date.now()
  const hit = subLinkCache.get(userId)
  if (hit && hit.exp > now) return hit.link
  let link: SubAccountLink | null = null
  try {
    // select('*'): the table has had different shapes (006 parent_id / 009 owner_id) until 043.
    const { data, error } = await supabaseAdmin().from('sub_accounts').select('*').eq('user_id', userId).limit(1)
    if (error) {
      if (isMissingDbObject(error)) warnMissingOnce('sub_accounts', error)
      else console.error('[sub-accounts] link lookup failed:', error.message)
      return null // not cached: retry on the next call
    }
    const row = (data?.[0] || null) as Record<string, unknown> | null
    const ownerId = (row?.owner_id || row?.parent_id) as string | undefined
    if (row && ownerId && ownerId !== userId) {
      link = {
        id: String(row.id),
        ownerId,
        isActive: row.is_active !== false && row.status !== 'suspended',
        limits: {
          messages: intOr(row.max_messages_month, -1),
          contacts: intOr(row.max_contacts, -1),
          instances: intOr(row.max_instances, -1),
          campaigns: intOr(row.max_campaigns, -1),
        },
      }
    }
  } catch (e) {
    console.error('[sub-accounts] link lookup error:', e)
    return null
  }
  subLinkCache.set(userId, { link, exp: now + SUB_LINK_TTL_MS })
  if (subLinkCache.size > 5000) subLinkCache.forEach((v, k) => { if (v.exp <= now) subLinkCache.delete(k) })
  return link
}

/**
 * The link of an account whose plan is managed by the owner who created it:
 * the sub-account is active and the owner's plan (still) includes sub-accounts.
 * null = the account has a plan of its own. Throws when the database does not answer.
 */
export async function managedByOwner(userId: string): Promise<SubAccountLink | null> {
  const link = await getSubAccountLink(userId)
  if (!link || !link.isActive) return null
  const plan = await ownPlan(link.ownerId)
  return !plan || plan.allow_sub_accounts !== false ? link : null
}

/** Drop the cached link after an owner changes a sub-account's limits. */
export function forgetSubAccountLink(userId: string) {
  subLinkCache.delete(userId)
}

export const SUB_ACCOUNT_DENIED_FEATURES = ['allow_sub_accounts', 'allow_reseller', 'allow_white_label', 'allow_gift_invites'] as const

export type SubAccountLimits = SubAccountLink['limits']
const SUB_LIMIT_COLUMNS: Record<keyof SubAccountLimits, string> = {
  messages: 'max_messages_month', contacts: 'max_contacts', instances: 'max_instances', campaigns: 'max_campaigns',
}

/**
 * The most an owner may hand to one sub-account: its own plan's limits
 * (Free plan when it has none / it expired). -1 = unlimited. Throws on DB errors.
 */
export async function ownerSubAccountCaps(ownerId: string): Promise<SubAccountLimits> {
  const plan = await getUserPlanOrThrow(ownerId)
  if (!plan) return { messages: -1, contacts: -1, instances: -1, campaigns: -1 } // no Free plan configured
  return {
    messages: planLimitValue(plan, SUB_LIMIT_COLUMNS.messages),
    contacts: planLimitValue(plan, SUB_LIMIT_COLUMNS.contacts),
    instances: planLimitValue(plan, SUB_LIMIT_COLUMNS.instances),
    campaigns: planLimitValue(plan, SUB_LIMIT_COLUMNS.campaigns),
  }
}

/** A sub-account limit never exceeds the owner's cap (-1 only when the cap is unlimited too). */
export function clampSubLimit(value: number, cap: number): number {
  if (cap < 0) return value
  if (value < 0) return cap
  return Math.min(value, cap)
}

export const SUB_LIMIT_FIELDS = [
  { field: 'max_contacts', key: 'contacts', def: -1 },
  { field: 'max_instances', key: 'instances', def: 1 },
  { field: 'max_messages_month', key: 'messages', def: 1000 },
  { field: 'max_campaigns', key: 'campaigns', def: -1 },
] as const

export type SubLimitError = { error: string; code: 'invalid_limit' | 'sub_limit_above_plan'; field: string; max?: number }

/**
 * Validates the max_* fields of a sub-account create / update body. Omitted
 * (or null) fields get the default when `withDefaults` (clamped to the caps),
 * otherwise they are left out. A value above the owner's cap — or -1 while the
 * cap is finite — is refused. `caps` null = no cap (platform admin).
 */
export function parseSubAccountLimits(
  body: Record<string, unknown>, caps: SubAccountLimits | null, withDefaults: boolean,
): { ok: true; values: Record<string, number> } | ({ ok: false } & SubLimitError) {
  const values: Record<string, number> = {}
  for (const { field, key, def } of SUB_LIMIT_FIELDS) {
    const raw = body[field]
    if (raw === undefined || raw === null || raw === '') {
      if (withDefaults) values[field] = caps ? clampSubLimit(def, caps[key]) : def
      continue
    }
    const s = typeof raw === 'number' || typeof raw === 'string' ? String(raw).trim() : ''
    const n = /^-?\d{1,9}$/.test(s) ? parseInt(s, 10) : NaN
    if (!Number.isFinite(n) || n < -1 || n > 10_000_000) {
      return { ok: false, error: `Invalid value for ${field}`, code: 'invalid_limit', field }
    }
    const cap = caps ? caps[key] : -1
    if (cap >= 0 && (n < 0 || n > cap)) {
      return { ok: false, error: `${field} is above your plan's limit (${cap})`, code: 'sub_limit_above_plan', field, max: cap }
    }
    values[field] = n
  }
  return { ok: true, values }
}

// ── Plan Limit Check ──────────────────────────────────────────────────────────
// What -1 and 0 mean: lib/plan-limits.ts. Above 0: count and compare.
// `failed`: the database did not answer (blocked, but not because of the plan).
export async function checkPlanLimit(
  userId: string,
  type: LimitType
): Promise<{ allowed: boolean; limit: number; current: number; failed?: boolean }> {

  const ALLOW = (limit = -1, current = 0) => ({ allowed: true,  limit, current })
  const BLOCK = (limit = 0,  current = 0) => ({ allowed: false, limit, current })

  try {
    const db = supabaseAdmin()

    // 0. Sub-account: the limits its owner set (no plan of its own).
    const link = await managedByOwner(userId)
    if (link && type === 'sub_accounts') return BLOCK(0, 0)
    if (link && (type === 'messages' || type === 'contacts' || type === 'instances' || type === 'campaigns')) {
      // Clamped to the owner's plan: a row saved before (or around) the owner's
      // own limits never grants more than that plan allows.
      const caps = await ownerSubAccountCaps(link.ownerId)
      const subLimit = clampSubLimit(link.limits[type], caps[type])
      if (subLimit < 0) return ALLOW(subLimit)
      if (subLimit === 0) return BLOCK(0, 0)
      const current = await countUsage(db, userId, type)
      return current >= subLimit ? BLOCK(subLimit, current) : ALLOW(subLimit, current)
    }

    // 1. Get user (quick replies, segments and links of a sub-account: its owner's plan)
    const { data: user, error: userErr } = await db
      .from('users')
      .select('plan_id, plan_expires_at, trial_ends_at')
      .eq('id', link ? link.ownerId : userId)
      .maybeSingle()
    if (userErr) throw userErr

    // No user found → allow (don't block)
    if (!user) return ALLOW()

    let planId = user.plan_id

    // Plan expired / trial expired → fall back to Free plan's limits
    // (not a hard block — Free plan limits apply instead)
    const expired = isPlanExpired(user)

    // No plan assigned, or expired → use Free plan's limits.
    // IMPORTANT: previously this returned ALLOW() (unlimited) — meaning Wix
    // users with no plan_id (e.g. before any purchase webhook) had NO
    // campaign limit at all.
    if (!planId || expired) {
      planId = null
    }

    // 2. Get plan
    let plan: Record<string, unknown> | null
    if (planId) {
      const { data, error: planErr } = await db.from('plans').select('*').eq('id', planId).maybeSingle()
      if (planErr) throw planErr
      plan = data
    } else plan = await getFreePlan(db)

    // No plans at all → allow
    if (!plan) return ALLOW()

    // 3. The limit (lib/plan-limits.ts: how -1 and 0 are read)
    const limit = type === 'sub_accounts' ? subAccountLimitValue(plan) : planLimitValue(plan, LIMIT_COLUMNS[type])
    if (limit < 0) return ALLOW()
    if (limit === 0) return BLOCK(0, 0)

    // 4. Count current usage ("this month" = calendar month in the user's time zone)
    const current = await countUsage(db, userId, type)

    // 5. Compare
    if (current >= limit) return BLOCK(limit, current)
    return ALLOW(limit, current)

  } catch (err) {
    // Fail CLOSED: an infrastructure error must not grant unlimited usage.
    console.error('[checkPlanLimit] error — blocking:', err)
    return { ...BLOCK(), failed: true }
  }
}

type LimitType = 'messages' | 'contacts' | 'instances' | 'campaigns' | 'sub_accounts' | 'quick_replies' | 'segments' | 'links'

const LIMIT_COLUMNS: Record<Exclude<LimitType, 'sub_accounts'>, string> = {
  messages: 'max_messages_month', contacts: 'max_contacts', instances: 'max_instances', campaigns: 'max_campaigns',
  quick_replies: 'max_quick_replies', segments: 'max_segments', links: 'max_links',
}

/** Kinds whose plan limit is simply how many of them exist. */
const COUNTED_TABLES = { quick_replies: 'quick_replies', segments: 'contact_segments', links: 'tracked_links' } as const

/**
 * Guard for creating quick replies, segments or tracked links: sends the answer
 * and returns true when the plan has no room for one more. What exists already is
 * never touched. Platform admins are not limited.
 */
export async function refuseOverPlanLimit(res: NextApiResponse, userId: string, type: keyof typeof COUNTED_TABLES): Promise<boolean> {
  const r = await checkPlanLimit(userId, type)
  if (r.allowed) return false
  if (r.failed) {
    res.status(500).json({ error: 'Could not check your plan', code: 'server_error' })
    return true
  }
  const { data: account } = await supabaseAdmin().from('users').select('role').eq('id', userId).maybeSingle()
  if (account?.role === 'admin') return false
  // PLAN_LIMIT: the spelling the mobile app has a text for.
  res.status(403).json({ error: `Your plan allows ${r.limit}. Upgrade your plan to add more.`, code: 'PLAN_LIMIT', limit: r.limit, current: r.current, upgrade_required: true })
  return true
}

/** Current usage for a plan limit (messages / campaigns: this calendar month). Throws on DB errors. */
async function countUsage(db: ReturnType<typeof supabaseAdmin>, userId: string, type: LimitType): Promise<number> {
  // "This month" is the calendar month in the user's time zone (users.timezone, default UTC).
  const now = new Date()
  let monthStart = monthStartInTz(now, 'UTC').toISOString()
  if (type === 'messages' || type === 'campaigns') {
    const { data: tzRow } = await db.from('users').select('timezone').eq('id', userId).maybeSingle()
    monthStart = monthStartInTz(now, (tzRow as { timezone?: string | null } | null)?.timezone || 'UTC').toISOString()
  }

  if (type === 'messages') {
    const { count } = await db.from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('direction', 'outbound')
      // Written on the phone itself or in the channel's own app: not sent by us.
      .or('meta->>source.is.null,meta->>source.neq.channel_echo')
      .gte('created_at', monthStart)
    if (count === null) throw new Error('message count unavailable')
    // OTP codes sent through the API count as messages too (WhatsApp Web OTPs are never stored as message rows).
    const { count: otpCount, error: otpErr } = await db.from('otp_codes')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('created_at', monthStart)
    return count + (otpErr ? 0 : (otpCount || 0))
  }
  if (type === 'contacts') {
    const { count } = await db.from('contacts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
    if (count === null) throw new Error('contact count unavailable')
    return count
  }
  if (type === 'instances') {
    const { count } = await db.from('whatsapp_instances')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      // A QR code nobody has scanned yet is not a number.
      .or('instance_type.is.null,instance_type.neq.wa_web,phone_number.neq.pending')
    if (count === null) throw new Error('instance count unavailable')
    return count
  }
  if (type === 'quick_replies' || type === 'segments' || type === 'links') {
    const { count, error } = await db.from(COUNTED_TABLES[type]).select('id', { count: 'exact', head: true }).eq('user_id', userId)
    if (error || count === null) throw new Error(`${type} count unavailable`)
    return count
  }
  if (type === 'sub_accounts') {
    // Active sub-accounts only: a suspended one frees its seat. Before
    // migration 043 the table may still use parent_id instead of owner_id.
    let r = await db.from('sub_accounts')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', userId)
      .eq('is_active', true)
    if (r.error && isMissingDbObject(r.error)) {
      r = await db.from('sub_accounts')
        .select('id', { count: 'exact', head: true })
        .eq('parent_id', userId)
    }
    if (r.error && isMissingDbObject(r.error)) return 0 // no usable table → nothing created yet
    if (r.error || r.count === null) throw new Error('sub-account count unavailable')
    return r.count
  }
  // campaigns CREATED this month — including ones deleted since (DELETE /api/campaigns/:id logs
  // `campaign_deleted` with the campaign's created_at), so delete + recreate doesn't reset the limit.
  const [{ count }, deleted] = await Promise.all([
    db.from('campaigns')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('created_at', monthStart),
    db.from('system_logs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('action', 'campaign_deleted')
      .gte('created_at', monthStart)
      .gte('details->>created_at', monthStart),
  ])
  if (count === null) throw new Error('campaign count unavailable')
  return count + (deleted.error ? 0 : (deleted.count || 0))
}

/** Standard 403 body when the plan's max_contacts is reached. */
export function contactLimitError(limit: number) {
  return {
    error: limit > 0
      ? `Contact limit reached: your plan allows ${limit} contacts. Upgrade your plan to add more.`
      : 'Contact limit reached for your plan.',
    code: 'plan_limit',
    upgrade_required: true,
    limit,
  }
}

// ── Plan Feature Check ────────────────────────────────────────────────────────
// IMPORTANT: Users with no plan_id (e.g. Wix installs before any purchase
// webhook has fired) are treated as being on the FREE plan's feature set —
// NOT "allow everything". Previously `!user.plan_id` short-circuited to
// `return true`, which let Wix free-tier users access every premium feature
// (Chatbot Builder, Automations, AI Agents, Campaigns) with no plan assigned.
export async function checkPlanFeature(
  userId: string,
  feature: 'allow_api_access' | 'allow_chatbot' | 'allow_automation' | 'allow_ai' | 'allow_analytics' |
           'allow_white_label' | 'allow_sub_accounts' | 'allow_reseller' | 'allow_gift_invites'
): Promise<boolean> {
  try {
    // Sub-account: the owner's plan decides (minus what a sub-account never gets).
    // One level only (the owner's own plan) — never follows a chain of links.
    const link = await managedByOwner(userId)
    if (link) {
      if ((SUB_ACCOUNT_DENIED_FEATURES as readonly string[]).includes(feature)) return false
      return checkOwnPlanFeature(link.ownerId, feature)
    }
    return checkOwnPlanFeature(userId, feature)
  } catch (err) {
    console.error('[checkPlanFeature] error — denying:', err)
    return false // fail closed
  }
}

type PlanFeature = Parameters<typeof checkPlanFeature>[1]

async function checkOwnPlanFeature(userId: string, feature: PlanFeature): Promise<boolean> {
  try {
    const db = supabaseAdmin()
    const { data: user, error: userErr } = await db.from('users').select('plan_id, plan_expires_at').eq('id', userId).maybeSingle()
    if (userErr) throw userErr

    let planId = user?.plan_id

    // Plan expired → fall back to Free plan's restrictions
    const expired = isPlanExpired(user)

    if (!planId || expired) {
      const free = await getFreePlan(db)
      return !free || free[feature] !== false
    }

    const { data: plan, error: planErr } = await db.from('plans').select(feature).eq('id', planId).maybeSingle()
    if (planErr) throw planErr
    if (!plan) return true
    return (plan as Record<string, unknown>)[feature] !== false
  } catch (err) {
    console.error('[checkPlanFeature] error — denying:', err)
    return false // fail closed
  }
}

// ── Get Full Plan ─────────────────────────────────────────────────────────────
/**
 * The plan whose limits apply to `userId` (a sub-account: its owner's). No
 * plan, an expired plan or a plan id that no longer exists → the Free plan,
 * like checkPlanLimit / checkPlanFeature. null only when there are no plans
 * at all. Throws on database errors (callers that enforce a limit must
 * fail closed).
 */
export async function getUserPlanOrThrow(userId: string): Promise<Record<string, unknown> | null> {
  // A sub-account uses its owner's plan.
  return ownPlan((await managedByOwner(userId))?.ownerId || userId)
}

/** The account's own plan, whoever created the account. Throws on database errors. */
async function ownPlan(userId: string): Promise<Record<string, unknown> | null> {
  const db = supabaseAdmin()
  const { data: user, error: userErr } = await db.from('users').select('plan_id, plan_expires_at, trial_ends_at').eq('id', userId).maybeSingle()
  if (userErr) throw userErr
  if (user?.plan_id && !isPlanExpired(user)) {
    const { data: plan, error: planErr } = await db.from('plans').select('*').eq('id', user.plan_id).maybeSingle()
    if (planErr) throw planErr
    if (plan) return plan
  }
  return getFreePlan(db)
}

/**
 * The Free plan (whatever the admin calls it). Not there → small built-in
 * limits; null only when there are no plans at all. Throws on database errors.
 */
export async function getFreePlan(db: ReturnType<typeof supabaseAdmin>): Promise<Record<string, unknown> | null> {
  const refs = await planRefs(db)
  if (!refs.length) return null
  const free = pickPlan(refs, 'free')
  if (!free) return BUILTIN_FREE_PLAN
  const { data, error } = await db.from('plans').select('*').eq('id', free.id).maybeSingle()
  if (error) throw error
  return data || BUILTIN_FREE_PLAN
}

/** getUserPlanOrThrow, but null on errors too (display / best-effort use). */
export async function getUserPlan(userId: string): Promise<Record<string, unknown> | null> {
  try {
    return await getUserPlanOrThrow(userId)
  } catch (err) {
    console.error('[getUserPlan] error:', err)
    return null
  }
}
