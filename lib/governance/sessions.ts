// Sign-in sessions (#101): one auth_sessions row per issued session, named by
// the `sid` claim of the session JWT. Lets people see where they are signed
// in and revoke one session (the owner: any team member's session).
//
// Compatibility: tokens without a sid (issued before migration 240, or while
// the table is missing) keep working exactly as before; a sid that cannot be
// looked up (table missing, DB error, row not found) is treated as active.
// Only an explicit revoked_at ends a session. Server-side only.
import type { NextApiRequest } from 'next'
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject, warnMissingOnce } from '../db-compat'
import { forgetPushTokens } from '../push-tokens'

const STATE_TTL_MS = 15_000
const TOUCH_EVERY_MS = 5 * 60_000
const SESSION_DAYS = 7
const stateCache = new Map<string, { revoked: boolean; seen: number; exp: number }>()
let missingUntil = 0

function clientIp(req?: NextApiRequest | null): string | null {
  if (!req) return null
  const nf = req.headers['x-nf-client-connection-ip']
  if (typeof nf === 'string' && nf.trim()) return nf.trim().slice(0, 64)
  const xff = req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim()
  return (xff || req.socket?.remoteAddress || '').slice(0, 64) || null
}

export function deviceLabel(ua: string): string {
  const s = ua || ''
  const os = /iPhone|iPad|iOS/i.test(s) ? 'iOS' : /Android/i.test(s) ? 'Android' : /Windows/i.test(s) ? 'Windows'
    : /Mac OS X|Macintosh/i.test(s) ? 'macOS' : /Linux/i.test(s) ? 'Linux' : ''
  const app = /WABEK|okhttp|Expo|CFNetwork|Dart/i.test(s) ? 'App'
    : /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox'
    : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : ''
  return [app, os].filter(Boolean).join(' · ') || 'Unknown device'
}

/** Records a new session; returns its id (the `sid` claim) or null when sessions are not available. */
export async function createSession(p: {
  userId: string; accountId?: string | null; method?: string; req?: NextApiRequest | null
  /** Overrides the device label (e.g. "Support access by WABEK"). */
  device?: string
  /** Overrides the 7-day lifetime (support sessions: their own expiry). */
  expiresAt?: Date
}): Promise<string | null> {
  if (missingUntil > Date.now()) return null
  const ua = String(p.req?.headers?.['user-agent'] || '').slice(0, 400)
  try {
    const { data, error } = await supabaseAdmin().from('auth_sessions').insert({
      user_id: p.userId,
      account_id: p.accountId || p.userId,
      method: String(p.method || 'password').slice(0, 30),
      device: p.device ? p.device.slice(0, 100) : deviceLabel(ua),
      ip_address: clientIp(p.req),
      user_agent: ua || null,
      expires_at: (p.expiresAt || new Date(Date.now() + SESSION_DAYS * 86400_000)).toISOString(),
    }).select('id').single()
    if (error) {
      if (isMissingDbObject(error)) { warnMissingOnce('auth_sessions (240)', error); missingUntil = Date.now() + 5 * 60_000 }
      else console.error('[sessions] create failed:', error.message)
      return null
    }
    return (data as { id: string }).id
  } catch (e) {
    console.error('[sessions] create error:', e)
    return null
  }
}

/**
 * Whether the session named by `sid` was revoked. Unknown / unavailable →
 * false (the token's own checks still apply). Also refreshes last_seen_at
 * every few minutes (best effort, never awaited by the caller's path).
 */
export async function isSessionRevoked(sid: string, userId: string, req?: NextApiRequest | null): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(sid)) return false
  const now = Date.now()
  const hit = stateCache.get(sid)
  if (hit && hit.exp > now) return hit.revoked
  if (missingUntil > now) return false
  try {
    const db = supabaseAdmin()
    const { data, error } = await db.from('auth_sessions').select('user_id, revoked_at, last_seen_at').eq('id', sid).maybeSingle()
    if (error) {
      if (isMissingDbObject(error)) { warnMissingOnce('auth_sessions (240)', error); missingUntil = now + 5 * 60_000 }
      return false
    }
    const row = data as { user_id: string; revoked_at: string | null; last_seen_at: string | null } | null
    // A sid that belongs to someone else is never accepted.
    const revoked = !!row && (!!row.revoked_at || row.user_id !== userId)
    const seen = row?.last_seen_at ? new Date(row.last_seen_at).getTime() : 0
    stateCache.set(sid, { revoked, seen, exp: now + STATE_TTL_MS })
    if (stateCache.size > 20000) stateCache.forEach((v, k) => { if (v.exp <= now) stateCache.delete(k) })
    if (row && !revoked && now - seen > TOUCH_EVERY_MS) {
      const ip = clientIp(req)
      db.from('auth_sessions').update({ last_seen_at: new Date(now).toISOString(), ...(ip ? { ip_address: ip } : {}) })
        .eq('id', sid).then(() => {}, () => {})
    }
    return revoked
  } catch {
    return false
  }
}

export interface SessionRow {
  id: string; user_id: string; account_id: string | null; method: string; device: string | null
  ip_address: string | null; created_at: string; last_seen_at: string; expires_at: string | null; revoked_at: string | null
}

const COLS = 'id, user_id, account_id, method, device, ip_address, created_at, last_seen_at, expires_at, revoked_at'

/** Active (not revoked, not expired) sessions of one person, newest first. Throws on DB errors. */
export async function listSessions(filter: { userId?: string; accountId?: string }, limit = 200): Promise<SessionRow[]> {
  let q = supabaseAdmin().from('auth_sessions').select(COLS).is('revoked_at', null)
    .gt('expires_at', new Date().toISOString()).order('last_seen_at', { ascending: false }).limit(limit)
  if (filter.userId) q = q.eq('user_id', filter.userId)
  if (filter.accountId) q = q.eq('account_id', filter.accountId)
  const { data, error } = await q
  if (error) throw error
  return (data || []) as SessionRow[]
}

/** The app swapped its token for a fresh one: the session lives on, and stays in the list. Best effort. */
export async function extendSession(sid: string, userId: string): Promise<void> {
  try {
    await supabaseAdmin().from('auth_sessions').update({ expires_at: new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString() })
      .eq('id', sid).eq('user_id', userId)
  } catch { /* the token itself decides */ }
}

/** Revokes sessions by id (scoped to a person or an account) and the notifications of the phones they belong to. Returns how many. Throws on DB errors. */
export async function revokeSessions(p: { ids?: string[]; userId?: string; accountId?: string; exceptId?: string | null; by: string }): Promise<number> {
  if (!p.userId && !p.accountId) return 0
  let q = supabaseAdmin().from('auth_sessions').update({ revoked_at: new Date().toISOString(), revoked_by: p.by }).is('revoked_at', null)
  if (p.userId) q = q.eq('user_id', p.userId)
  if (p.accountId) q = q.eq('account_id', p.accountId)
  if (p.ids) q = q.in('id', p.ids.filter(id => /^[0-9a-f-]{36}$/i.test(id)))
  if (p.exceptId) q = q.neq('id', p.exceptId)
  const { data, error } = await q.select('id')
  if (error) throw error
  const revoked = ((data || []) as { id: string }[]).map(r => r.id)
  for (const id of revoked) stateCache.delete(id)
  await forgetPushTokens({ sessionIds: revoked })
  return revoked.length
}

/** Best effort: marks every session of a person revoked (e.g. "log out everywhere"). Never throws. */
export async function revokeAllSessionsQuietly(userId: string, by: string): Promise<void> {
  try { await revokeSessions({ userId, by }) } catch { /* table missing → token_version still applies */ }
}
