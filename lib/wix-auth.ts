// Wix authentication helpers. Server-side only.
//
// 1. verifyWixInstance(): the `instance` query parameter Wix passes to app
//    pages in the site dashboard is `<signature>.<payload>` where
//    payload = base64url(JSON) and signature = base64url(HMAC-SHA256(payload,
//    WIX_APP_SECRET)). Only a correctly signed instance proves the caller is
//    an admin of that Wix site. Plain instance UUIDs prove nothing.
// 2. verifyWixWebhook(): Wix app webhooks are JWTs signed RS256 with the
//    app's private key; we verify them with WIX_PUBLIC_KEY.
// 3. resolveWixCaller(): API routes used by the Wix app page accept either a
//    signed Wix instance (x-wix-instance header / `instance` param) or a
//    logged-in WABEK user (requireAuth). The WABEK user id is always derived
//    server-side, never taken from the request.

import { NextApiRequest, NextApiResponse } from 'next'
import { createHash, createHmac, randomBytes } from 'crypto'
import { importSPKI, jwtVerify, decodeJwt, KeyLike, JWTPayload as JoseJWTPayload } from 'jose'
import { safeEqual, requireEnv } from './security'
import { supabaseAdmin } from './supabase'
import { requireAuth, memberCan, type JWTPayload, type MemberArea } from './auth'
import { isMissingDbObject, warnMissingOnce } from './db-compat'

export interface WixInstance {
  instanceId: string
  uid?: string
  permissions?: string
  signDate?: string
  vendorProductId?: string
  siteOwnerId?: string
  [k: string]: unknown
}

function toBase64Url(s: string): string {
  return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// Signed instances older than this are refused (Wix re-signs on every page load).
const MAX_INSTANCE_AGE_MS = (Number(process.env.WIX_INSTANCE_MAX_AGE_HOURS) || 48) * 3600 * 1000

/** Verify a Wix `instance` parameter. Returns its payload, or null if unsigned/invalid/expired. */
/**
 * Whether the Wix app credentials are configured. When not, writes a clear
 * 503 'Wix app not configured' and returns false (no crash, no misleading
 * "invalid session" error).
 */
export function wixAppConfigured(res: NextApiResponse, opts: { needAppId?: boolean } = {}): boolean {
  const missing = [
    !process.env.WIX_APP_SECRET ? 'WIX_APP_SECRET' : null,
    opts.needAppId && !process.env.WIX_APP_ID ? 'WIX_APP_ID' : null,
  ].filter(Boolean)
  if (!missing.length) return true
  console.error(`[wix-auth] Wix app not configured: ${missing.join(', ')} not set`)
  res.status(503).json({ error: 'Wix app not configured', code: 'wix_not_configured' })
  return false
}

export function verifyWixInstance(instance: unknown): WixInstance | null {
  if (typeof instance !== 'string') return null
  const raw = instance.split('#')[0].trim()
  const dot = raw.indexOf('.')
  if (dot <= 0 || dot === raw.length - 1) return null
  const signature = raw.slice(0, dot)
  const payload = raw.slice(dot + 1)

  const secret = process.env.WIX_APP_SECRET
  if (!secret) {
    console.error('[wix-auth] WIX_APP_SECRET is not set — cannot verify Wix instances')
    return null
  }
  const expected = createHmac('sha256', secret).update(payload).digest('base64url')
  if (!safeEqual(toBase64Url(signature), expected)) return null

  let data: WixInstance
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!data || typeof data.instanceId !== 'string' || !data.instanceId) return null

  const now = Date.now()
  if (typeof data.expirationDate === 'string' && new Date(data.expirationDate).getTime() < now) return null
  if (typeof data.signDate === 'string') {
    const signed = new Date(data.signDate).getTime()
    if (!Number.isNaN(signed) && now - signed > MAX_INSTANCE_AGE_MS) return null
  }
  return data
}

/** The signed instance from the request: x-wix-instance header, then `instance` in body/query. */
export function getWixInstanceParam(req: NextApiRequest): string | null {
  const h = req.headers['x-wix-instance']
  if (typeof h === 'string' && h) return h
  const b = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>).instance : undefined
  if (typeof b === 'string' && b) return b
  const q = req.query.instance
  if (typeof q === 'string' && q) return q
  return null
}

type LinkRow = { id?: string; user_id: string; connected_at?: string | null; linked_by?: string | null; api_key_id?: string | null }

/**
 * Whether a link still stands (migration 048 columns; absent → always):
 * a link made with an API key ends when that key is revoked / deleted, a
 * link made by someone other than the account owner ends when that person
 * is no longer an active team member.
 */
async function linkStillValid(db: ReturnType<typeof supabaseAdmin>, link: LinkRow): Promise<boolean> {
  if (link.api_key_id) {
    const { data: key, error } = await db.from('api_keys').select('id, is_active').eq('id', link.api_key_id).maybeSingle()
    if (error) return true // never unlink on a transient error
    if (!key || key.is_active === false) return false
  }
  if (link.linked_by && link.linked_by !== link.user_id) {
    const { data: m, error } = await db.from('team_members').select('id')
      .eq('owner_id', link.user_id).eq('user_id', link.linked_by).eq('status', 'active').limit(1)
    if (error) return true
    if (!m?.length) return false
  }
  return true
}

/**
 * WABEK user linked to a Wix instance id (oldest link wins if several exist).
 * A link whose API key was revoked, or whose (team member) creator was
 * removed, is deleted here and no longer counts.
 */
export async function getLinkedUserId(wixInstanceId: string): Promise<string | null> {
  const db = supabaseAdmin()
  let { data, error } = await db
    .from('wix_user_links')
    .select('id, user_id, connected_at, linked_by, api_key_id')
    .eq('wix_instance_id', wixInstanceId)
    .order('connected_at', { ascending: true })
    .limit(1)
  if (error && isMissingDbObject(error)) {
    warnMissingOnce('wix_user_links.linked_by / api_key_id (048)', error)
    ;({ data, error } = await db.from('wix_user_links').select('id, user_id, connected_at')
      .eq('wix_instance_id', wixInstanceId).order('connected_at', { ascending: true }).limit(1) as unknown as { data: typeof data; error: typeof error })
  }
  const link = (data?.[0] || null) as LinkRow | null
  if (!link?.user_id) return null
  if (!(await linkStillValid(db, link))) {
    console.warn(`[wix-auth] link of Wix instance ${wixInstanceId} to ${link.user_id} is no longer valid (key revoked / member removed) — unlinked`)
    await db.from('wix_user_links').delete().eq('wix_instance_id', wixInstanceId).eq('user_id', link.user_id)
    return null
  }
  return link.user_id
}

export interface LinkMeta {
  /** Who made the link (the account owner's id for owner links). */
  linkedBy?: string | null
  /** api_keys.id when the link was made with an API key (/api/wix/setup). */
  apiKeyId?: string | null
  /** The account the Wix app made for this store: the link moves away from it (the account itself stays). */
  from?: string | null
}

// ── One-time code: a store from the Wix app page to an existing account ───────
const LINK_CODE_MS = 20 * 60_000
const linkCodeKey = (code: string) => `wix_link_${createHash('sha256').update(code).digest('hex')}`

/** Made for a verified Wix session (/api/wix/link-account); only its hash is stored. */
export async function createWixLinkCode(instanceId: string, from: string | null): Promise<string | null> {
  const code = randomBytes(24).toString('hex')
  const now = new Date().toISOString()
  const { error } = await supabaseAdmin().from('system_settings').insert({ key: linkCodeKey(code), value: { instance_id: instanceId, from }, updated_at: now })
  if (error) { console.error('[wix-auth] link code not saved:', error.message); return null }
  return code
}

/** The store behind a code; `use` = the code ends here. null = unknown, used or too old. */
export async function readWixLinkCode(code: unknown, use: boolean): Promise<{ instanceId: string; from: string | null; siteName: string | null } | null> {
  if (typeof code !== 'string' || !/^[a-f0-9]{48}$/.test(code)) return null
  const db = supabaseAdmin()
  const rows = db.from('system_settings')
  const since = new Date(Date.now() - LINK_CODE_MS).toISOString()
  const { data } = use
    ? await rows.delete().eq('key', linkCodeKey(code)).gte('updated_at', since).select('value').maybeSingle()
    : await rows.select('value').eq('key', linkCodeKey(code)).gte('updated_at', since).maybeSingle()
  const v = data?.value as { instance_id?: string; from?: string | null } | undefined
  if (!v?.instance_id) return null
  const { data: install } = await db.from('wix_installations').select('site_name').eq('wix_instance_id', v.instance_id).maybeSingle()
  return { instanceId: v.instance_id, from: v.from || null, siteName: (install?.site_name as string) || null }
}

/**
 * Link a (verified) Wix instance to a WABEK user. Refuses when the store is
 * already linked to another account, and never overwrites an existing
 * installation owner. Only the account owner (or a full-scope API key of the
 * owner) may call this — see /api/wix/connect, /setup.
 */
export async function linkWixInstance(userId: string, wixInstanceId: string, meta: LinkMeta = {}): Promise<'linked' | 'taken'> {
  const db = supabaseAdmin()
  const { data: links, error: unread } = await db.from('wix_user_links').select('user_id').eq('wix_instance_id', wixInstanceId)
  if (unread) throw unread
  const others = (links || []).filter(l => l.user_id !== userId)
  if (others.some(l => l.user_id !== meta.from)) return 'taken'
  if (others.length) {
    const { error } = await db.from('wix_user_links').delete().eq('wix_instance_id', wixInstanceId).eq('user_id', meta.from as string)
    if (error) throw error
    await db.from('wix_installations').update({ owner_id: userId }).eq('wix_instance_id', wixInstanceId)
  }

  const now = new Date().toISOString()
  const { data: install } = await db.from('wix_installations').select('id').eq('wix_instance_id', wixInstanceId).maybeSingle()
  if (!install) {
    await db.from('wix_installations').insert({ wix_instance_id: wixInstanceId, owner_id: userId, installed_at: now, updated_at: now })
  } else {
    await reactivateWixInstallation(wixInstanceId)
  }
  const base = { user_id: userId, wix_instance_id: wixInstanceId, connected_at: now }
  const audit = { linked_by: meta.linkedBy ?? userId, api_key_id: meta.apiKeyId ?? null }
  if (links?.length === others.length) {
    const { error } = await db.from('wix_user_links').upsert({ ...base, ...audit }, { onConflict: 'user_id,wix_instance_id' })
    if (error && isMissingDbObject(error)) {
      warnMissingOnce('wix_user_links.linked_by / api_key_id (048)', error)
      await db.from('wix_user_links').upsert(base, { onConflict: 'user_id,wix_instance_id' })
    }
  } else {
    // Re-linked by the owner: record who did it now (a key link becomes an owner link).
    const { error } = await db.from('wix_user_links').update(audit).eq('wix_instance_id', wixInstanceId).eq('user_id', userId)
    if (error && !isMissingDbObject(error)) console.error('[wix-auth] link audit update failed:', error.message)
  }
  return 'linked'
}

// ── Wix-created accounts / magic link ─────────────────────────────────────────

const WIX_EMAIL_DOMAIN = 'wix.waabek.com'
const safeKey = (v: string) => v.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)

/**
 * Email of the WABEK account auto-created for a Wix site: keyed on the Wix
 * SITE OWNER (siteOwnerId), never on the viewing user (uid, may be a
 * collaborator). Without a siteOwnerId it is keyed on the FULL instance id
 * (one account per site), never a truncated one that could collide.
 */
export function wixAccountEmail(wix: WixInstance): string {
  const owner = safeKey(String(wix.siteOwnerId || ''))
  if (owner) return `wix_${owner}@${WIX_EMAIL_DOMAIN}`
  return `wix_i_${safeKey(wix.instanceId.replace(/-/g, ''))}@${WIX_EMAIL_DOMAIN}`
}


/**
 * Whether "Open full dashboard" (/api/wix/magic-link) may mint a session for
 * `userId` from this signed instance. Only for an account that was CREATED
 * FOR THIS WIX SITE OWNER by the Wix app (it has no password; email
 * wixAccountEmail), opened by the site owner themself, and only while the
 * installation's recorded owner matches. A regular WABEK account linked to a
 * store must sign in normally (site collaborators must never get it).
 */
export async function magicLinkAllowed(userId: string, wix: WixInstance): Promise<boolean> {
  const owner = String(wix.siteOwnerId || '')
  // The viewer must be the site owner (Wix sends uid = the logged-in user).
  if (owner && wix.uid && String(wix.uid) !== owner) return false
  const db = supabaseAdmin()
  const { data: u } = await db.from('users').select('email').eq('id', userId).maybeSingle()
  const email = String(u?.email || '').toLowerCase()
  if (!email || email !== wixAccountEmail(wix).toLowerCase()) return false
  // wix_installations.owner_id: the WABEK user id (auto-connect / link) or
  // the Wix owner uid (OAuth install). Either way it must match.
  const { data: install } = await db.from('wix_installations').select('owner_id').eq('wix_instance_id', wix.instanceId).maybeSingle()
  const recorded = String(install?.owner_id || '')
  if (recorded && recorded !== userId && !(owner && recorded === owner)) return false
  return true
}

/**
 * Undo an App Removed mark (reinstall / relink). A separate update whose
 * error is only logged: before migration 034 the columns do not exist and
 * nothing else may fail because of that.
 */
export async function reactivateWixInstallation(wixInstanceId: string): Promise<void> {
  const { error } = await supabaseAdmin().from('wix_installations')
    .update({ status: 'active', removed_at: null })
    .eq('wix_instance_id', wixInstanceId)
    .eq('status', 'removed')
  if (error && !/status|removed_at|column/i.test(error.message)) {
    console.error('[wix-auth] reactivate installation failed:', error.message)
  }
}

export interface WixCaller {
  userId: string
  /** Set when the caller proved a Wix site via a signed instance. */
  wixInstanceId?: string
  wix?: WixInstance
  via: 'wix' | 'session'
  /** The dashboard session (via 'session'): team role / permissions. */
  session?: JWTPayload
}

/**
 * Whether the caller may do `method` in `area`. A signed Wix instance is an
 * admin of that Wix site (the Wix app page); a dashboard session follows the
 * team permissions like every other dashboard API.
 */
export function wixCallerCan(caller: WixCaller, area: MemberArea, method: string): boolean {
  if (caller.via === 'wix') return true
  return !!caller.session && memberCan(caller.session, area, method)
}

/** resolveWixCaller + wixCallerCan; sends 403 member_forbidden when not allowed. */
export async function requireWixCaller(req: NextApiRequest, res: NextApiResponse, area: MemberArea, method = String(req.method || 'GET')): Promise<WixCaller | null> {
  const caller = await resolveWixCaller(req, res)
  if (!caller) return null
  if (!wixCallerCan(caller, area, method)) {
    res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden', role: caller.session?.memberRole || 'viewer' })
    return null
  }
  return caller
}

/**
 * Authenticate an /api/wix/* request. A signed Wix instance wins; otherwise
 * falls back to the WABEK session (requireAuth). Sends 401 and returns null
 * when neither is present/valid.
 */
export async function resolveWixCaller(req: NextApiRequest, res: NextApiResponse): Promise<WixCaller | null> {
  const param = getWixInstanceParam(req)
  if (param) {
    if (!wixAppConfigured(res)) return null
    const wix = verifyWixInstance(param)
    if (!wix) {
      res.status(401).json({ error: 'Invalid or expired Wix session. Please reopen the app from your Wix dashboard.' })
      return null
    }
    const userId = await getLinkedUserId(wix.instanceId)
    if (!userId) {
      res.status(401).json({ error: 'Store not connected. Please open the app from your Wix dashboard.' })
      return null
    }
    return { userId, wixInstanceId: wix.instanceId, wix, via: 'wix' }
  }
  const user = await requireAuth(req, res)
  if (!user) return null
  return { userId: user.userId, via: 'session', session: user }
}

// ── Webhooks ──────────────────────────────────────────────────────────────────
let publicKeyPromise: Promise<KeyLike> | null = null

function wixPublicKey(): Promise<KeyLike> {
  if (!publicKeyPromise) {
    let pem = requireEnv('WIX_PUBLIC_KEY').replace(/\\n/g, '\n').trim()
    if (!pem.includes('BEGIN PUBLIC KEY')) {
      const body = pem.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') || ''
      pem = `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`
    }
    const pending = importSPKI(pem, 'RS256')
    pending.catch(() => { publicKeyPromise = null })
    publicKeyPromise = pending
    return pending
  }
  return publicKeyPromise
}

export function isWixPublicKeyConfigured(): boolean {
  return !!process.env.WIX_PUBLIC_KEY
}

/**
 * Decode a Wix webhook JWT WITHOUT verifying it. Only for the order webhook
 * outside production while WIX_PUBLIC_KEY is not configured; never for
 * billing. Returns null when the body is not a JWT.
 */
export function decodeUnverifiedWixWebhook(rawBody: string): JoseJWTPayload | null {
  try {
    return decodeJwt(rawBody.trim())
  } catch {
    return null
  }
}

/** Verify a Wix webhook body (a JWT). Throws if WIX_PUBLIC_KEY is missing; returns null if invalid. */
export async function verifyWixWebhook(rawBody: string): Promise<JoseJWTPayload | null> {
  const key = await wixPublicKey()
  try {
    const { payload } = await jwtVerify(rawBody.trim(), key, { algorithms: ['RS256'] })
    return payload
  } catch {
    return null
  }
}

/** Parse a field that Wix may send as a JSON string or an object. */
export function parseMaybeJson(v: unknown): Record<string, any> | null {
  if (!v) return null
  if (typeof v === 'object') return v as Record<string, any>
  if (typeof v === 'string') {
    try { return JSON.parse(v) } catch { return null }
  }
  return null
}
