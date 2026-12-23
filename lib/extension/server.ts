// Chrome extension — pairing, scoped-token auth and the contact panel data.
//
// Auth model: the dashboard (or the mobile app — same bearer session,
// lib/auth.ts) creates a short-lived pairing code; the extension exchanges it
// for a scoped token `wbx_…` that ONLY works on /api/extension/* (it is not a
// JWT, so requireAuth refuses it everywhere else). The token acts as the
// person who paired it, with that person's team permissions, and ends when
// it is revoked, expires, or when the person logs out everywhere.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getUserPlanOrThrow, getClientIp, hitRateLimit } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { isLoginSuspended } from '@/lib/account-state'
import { effectivePermissions, levelAllows, type PermGroup, type PermissionMap } from '@/lib/team-permissions'
import type { MemberRole } from '@/lib/auth'
import { recordAccess, type RecordAccess } from '@/lib/governance/scope'
import {
  deviceLabel, extensionTokenFrom, newExtensionToken, newPairingCode, normalizePairingCode, PAIRING_TTL_MS, SESSION_TTL_DAYS,
  sessionState, sha256, underDeviceLimit,
} from './core'

export type DB = ReturnType<typeof supabaseAdmin>

export class NotMigrated extends Error { constructor() { super('not_migrated') } }

export function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new NotMigrated()
    throw new Error((r.error as { message?: string })?.message || 'db error')
  }
  return r.data
}

export function sendError(res: NextApiResponse, e: unknown) {
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'The Chrome extension is not set up on this server yet', code: 'not_migrated' })
  console.error('[extension] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

// ── Plan ──────────────────────────────────────────────────────────────────────

export interface ExtAccess { allowed: boolean; maxDevices: number }

export async function extensionAccess(ownerId: string): Promise<ExtAccess> {
  const plan = await getUserPlanOrThrow(ownerId)
  if (!plan) return { allowed: true, maxDevices: -1 }
  const n = parseInt(String(plan.max_extension_devices ?? ''), 10)
  return { allowed: plan.allow_chrome_extension === true, maxDevices: Number.isFinite(n) ? n : 0 }
}

export const planLocked = (res: NextApiResponse) =>
  res.status(403).json({ error: 'Your plan does not include the Chrome extension', code: 'plan_feature', feature: 'allow_chrome_extension', upgrade_required: true })

async function activeDevices(db: DB, ownerId: string): Promise<number> {
  const { count, error } = await db.from('extension_sessions').select('id', { count: 'exact', head: true })
    .eq('user_id', ownerId).is('revoked_at', null).gt('expires_at', new Date().toISOString())
  if (error) check({ data: null, error })
  return count || 0
}

// ── Pairing (dashboard side) ─────────────────────────────────────────────────

export async function createPairingCode(db: DB, ownerId: string, actorId: string, label: string | null): Promise<{ ok: true; code: string; expires_at: string } | { ok: false; code: 'device_limit'; limit: number }> {
  const access = await extensionAccess(ownerId)
  if (!underDeviceLimit(access.maxDevices, await activeDevices(db, ownerId))) return { ok: false, code: 'device_limit', limit: access.maxDevices }
  // One live code per person: older unused codes stop working.
  check(await db.from('extension_pairing_codes').update({ used_at: new Date().toISOString() }).eq('user_id', ownerId).eq('actor_user_id', actorId).is('used_at', null))
  for (let i = 0; i < 3; i++) {
    const code = newPairingCode()
    const expires_at = new Date(Date.now() + PAIRING_TTL_MS).toISOString()
    const r = await db.from('extension_pairing_codes').insert({ user_id: ownerId, actor_user_id: actorId, code_hash: sha256(code), label, expires_at })
    if (!r.error) return { ok: true, code, expires_at }
    if ((r.error as { code?: string }).code !== '23505') check(r)
  }
  throw new Error('could not create a unique pairing code')
}

export interface SessionOut {
  id: string; label: string | null; user_agent: string | null; token_hint: string | null; actor_user_id: string; actor_name: string | null
  created_at: string; last_used_at: string | null; expires_at: string; mine: boolean
}

export async function listSessions(db: DB, ownerId: string, actorId: string, all: boolean): Promise<SessionOut[]> {
  let q = db.from('extension_sessions').select('id, label, user_agent, token_hint, actor_user_id, created_at, last_used_at, expires_at')
    .eq('user_id', ownerId).is('revoked_at', null).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(200)
  if (!all) q = q.eq('actor_user_id', actorId)
  const rows = (check(await q) || []) as Omit<SessionOut, 'actor_name' | 'mine'>[]
  const ids = Array.from(new Set(rows.map(r => r.actor_user_id)))
  const { data: people } = ids.length ? await db.from('users').select('id, name, email').in('id', ids) : { data: [] }
  const name = (id: string) => {
    const p = (people || []).find((x: { id: string }) => x.id === id) as { name?: string; email?: string } | undefined
    return p?.name || p?.email || null
  }
  return rows.map(r => ({ ...r, actor_name: name(r.actor_user_id), mine: r.actor_user_id === actorId }))
}

/** Revoke one paired browser. Members may only revoke their own unless `all`. */
export async function revokeExtensionSession(db: DB, ownerId: string, actorId: string, id: string, all: boolean): Promise<boolean> {
  let q = db.from('extension_sessions').update({ revoked_at: new Date().toISOString() }).eq('user_id', ownerId).eq('id', id).is('revoked_at', null)
  if (!all) q = q.eq('actor_user_id', actorId)
  const { data } = await q.select('id')
  return !!data?.length
}

// ── Pairing (extension side): code → token ───────────────────────────────────

export type ExchangeResult =
  | { ok: true; token: string; expires_at: string }
  | { ok: false; status: number; code: 'invalid_code' | 'rate_limited' | 'device_limit' | 'plan_feature' }

export async function exchangePairingCode(db: DB, rawCode: unknown, meta: { ip: string; userAgent: string; label?: unknown }): Promise<ExchangeResult> {
  if (!(await hitRateLimit(`ext-pair-ip:${meta.ip}`, 10, 15 * 60))) return { ok: false, status: 429, code: 'rate_limited' }
  const code = normalizePairingCode(rawCode)
  if (!code) return { ok: false, status: 400, code: 'invalid_code' }
  // Single use: only the request that sets used_at wins.
  const now = new Date().toISOString()
  const { data: rows, error } = await db.from('extension_pairing_codes').update({ used_at: now })
    .eq('code_hash', sha256(code)).is('used_at', null).gt('expires_at', now).select('user_id, actor_user_id, label')
  if (error) check({ data: null, error })
  const pc = rows?.[0] as { user_id: string; actor_user_id: string; label: string | null } | undefined
  if (!pc) return { ok: false, status: 400, code: 'invalid_code' }

  const access = await extensionAccess(pc.user_id)
  if (!access.allowed) return { ok: false, status: 403, code: 'plan_feature' }
  if (!underDeviceLimit(access.maxDevices, await activeDevices(db, pc.user_id))) return { ok: false, status: 403, code: 'device_limit' }

  const actor = await loadActor(db, pc.actor_user_id)
  if (!actor || actor.ownerId !== pc.user_id) return { ok: false, status: 400, code: 'invalid_code' }

  const token = newExtensionToken()
  const expires_at = new Date(Date.now() + SESSION_TTL_DAYS * 86400_000).toISOString()
  const typed = String(meta.label ?? '').trim().slice(0, 80)
  check(await db.from('extension_sessions').insert({
    user_id: pc.user_id, actor_user_id: pc.actor_user_id, token_hash: sha256(token), token_hint: token.slice(-4),
    label: typed || pc.label || deviceLabel(meta.userAgent), user_agent: meta.userAgent.slice(0, 300),
    token_version: actor.tokenVersion, expires_at, last_used_at: now, last_ip: meta.ip.slice(0, 64),
  }))
  return { ok: true, token, expires_at }
}

// ── Scoped-token auth for /api/extension/* ───────────────────────────────────

interface Actor { id: string; email: string; ownerId: string; tokenVersion: number; isMember: boolean; role: MemberRole | null; perms: PermissionMap | null; name: string | null }

async function loadActor(db: DB, actorId: string): Promise<Actor | null> {
  const { data: u } = await db.from('users').select('id, email, name, is_active, sub_account_of, token_version').eq('id', actorId).maybeSingle()
  const user = u as { id: string; email: string; name?: string | null; is_active?: boolean | null; sub_account_of?: string | null; token_version?: number | null } | null
  if (!user || await isLoginSuspended(user)) return null
  const tv = typeof user.token_version === 'number' ? user.token_version : 0
  if (!user.sub_account_of) return { id: user.id, email: user.email, ownerId: user.id, tokenVersion: tv, isMember: false, role: null, perms: null, name: user.name || null }
  const { data: m } = await db.from('team_members').select('*').eq('owner_id', user.sub_account_of).eq('user_id', user.id).eq('status', 'active').limit(1)
  const membership = m?.[0] as { role?: string; permissions?: unknown } | undefined
  if (!membership) return null
  const role: MemberRole = (['admin', 'agent', 'viewer'] as const).includes(membership.role as MemberRole) ? membership.role as MemberRole : 'viewer'
  return { id: user.id, email: user.email, ownerId: user.sub_account_of, tokenVersion: tv, isMember: true, role, perms: effectivePermissions(role, membership.permissions), name: user.name || null }
}

export interface ExtCtx {
  db: DB
  ownerId: string
  actorId: string
  sessionId: string
  actor: Actor
  /** Whether this person may `need` in a permission group (owners and team admins always may). */
  can: (group: PermGroup, need: 'view' | 'edit') => boolean
  /** Which records this person may see (record access, branches). */
  access: RecordAccess
}

/**
 * Authenticates an extension request (Bearer wbx_…) and checks the plan.
 * With `group`, also the team permission (view for GET, edit otherwise).
 */
export async function requireExtension(req: NextApiRequest, res: NextApiResponse, group?: PermGroup, need?: 'view' | 'edit'): Promise<ExtCtx | null> {
  res.setHeader('Cache-Control', 'no-store')
  const token = extensionTokenFrom(req.headers.authorization)
  if (!token) { res.status(401).json({ error: 'Pair the extension again', code: 'unpaired' }); return null }
  const db = supabaseAdmin()
  try {
    const s = check(await db.from('extension_sessions').select('id, user_id, actor_user_id, expires_at, revoked_at, token_version, last_used_at')
      .eq('token_hash', sha256(token)).maybeSingle()) as { id: string; user_id: string; actor_user_id: string; expires_at: string; revoked_at: string | null; token_version: number; last_used_at: string | null } | null
    if (!s) { res.status(401).json({ error: 'Pair the extension again', code: 'unpaired' }); return null }
    const actor = await loadActor(db, s.actor_user_id)
    if (!actor || actor.ownerId !== s.user_id) { res.status(401).json({ error: 'Pair the extension again', code: 'unpaired' }); return null }
    const state = sessionState(s, actor.tokenVersion, Date.now())
    if (state !== 'ok') { res.status(401).json({ error: 'Pair the extension again', code: 'unpaired', reason: state }); return null }
    const access = await extensionAccess(s.user_id)
    if (!access.allowed) { planLocked(res); return null }
    const can = (g: PermGroup, n: 'view' | 'edit') => !actor.isMember || actor.role === 'admin' || levelAllows(actor.perms?.[g], n)
    if (group) {
      const lvl = need || (['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase()) ? 'view' : 'edit')
      if (!can(group, lvl)) { res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' }); return null }
    }
    if (!s.last_used_at || Date.now() - Date.parse(s.last_used_at) > 5 * 60_000) {
      await db.from('extension_sessions').update({ last_used_at: new Date().toISOString(), last_ip: getClientIp(req).slice(0, 64) }).eq('id', s.id)
    }
    const records = await recordAccess({ userId: s.user_id, actualUserId: actor.isMember ? actor.id : undefined, memberRole: actor.role || undefined, memberPermissions: actor.perms || undefined })
    return { db, ownerId: s.user_id, actorId: actor.id, sessionId: s.id, actor, can, access: records }
  } catch (e) {
    sendError(res, e)
    return null
  }
}
