// Record access scopes (#99) — the shared helper the CRM areas call.
//
//   const scope = await recordScopeFor(user)            // dashboard session
//   const scope = await apiRecordScope(auth)            // /api/v1 (API key or session)
//   q = applyScope(q, scope, SCOPE_COLUMNS.deal)        // list queries
//   if (!rowInScope(scope, row, SCOPE_COLUMNS.deal))     // detail / update / delete → 404
//
// Owners and team admins get { mode: 'all' } without any lookup, and so does
// everyone while the account has not turned record scopes on (the default):
// lists and records behave exactly as before. Server-side only.
import { supabaseAdmin } from '../supabase'
import type { JWTPayload } from '../auth'
import type { ApiKeyAuth } from '../api-key-auth'
import { govSettings } from './settings'
import {
  ALL_SCOPE, SCOPE_COLUMNS, isScopeLevel, resolveScope, rowInScope,
  type RecordScope, type ScopedEntity, type ScopeLevel,
} from './scope-logic'

export { ALL_SCOPE, SCOPE_COLUMNS, applyScope, rowInScope, scopeOrFilter } from './scope-logic'
export type { RecordScope, ScopedEntity } from './scope-logic'

const TTL_MS = 30_000
const cache = new Map<string, { v: RecordScope; exp: number }>()

/** Scope of one person in an account. Lookup failures → "all" (previous behaviour). */
export async function scopeForMember(ownerId: string, memberId: string, memberRole: 'admin' | 'agent' | 'viewer' | null): Promise<RecordScope> {
  if (!memberId || memberId === ownerId || memberRole === 'admin') return ALL_SCOPE
  let s
  try { s = await govSettings(ownerId) } catch { return ALL_SCOPE }
  if (!s.record_scopes_enabled) return ALL_SCOPE
  const key = `${ownerId}:${memberId}:${memberRole || ''}`
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && hit.exp > now) return hit.v
  try {
    const db = supabaseAdmin()
    const [own, teams] = await Promise.all([
      db.from('governance_member_scopes').select('scope').eq('user_id', ownerId).eq('member_id', memberId).maybeSingle(),
      db.from('governance_teams').select('id, lead_id, governance_team_members(member_id)').eq('user_id', ownerId),
    ])
    if (own.error || teams.error) return ALL_SCOPE
    const explicit = isScopeLevel((own.data as { scope?: string } | null)?.scope) ? (own.data as { scope: ScopeLevel }).scope : null
    const v = resolveScope({
      enabled: true,
      isOwner: false,
      memberRole,
      memberId,
      explicit,
      defaults: { agent: s.default_scope_agent, viewer: s.default_scope_viewer },
      teams: ((teams.data || []) as { lead_id: string | null; governance_team_members: { member_id: string }[] | null }[])
        .map(t => ({ lead_id: t.lead_id, member_ids: (t.governance_team_members || []).map(m => m.member_id) })),
    })
    cache.set(key, { v, exp: now + TTL_MS })
    if (cache.size > 5000) cache.forEach((x, k) => { if (x.exp <= now) cache.delete(k) })
    return v
  } catch {
    return ALL_SCOPE
  }
}

/** Scope of a dashboard caller (requireAuth / requireMemberAccess payload). */
export async function recordScopeFor(user: Pick<JWTPayload, 'userId' | 'actualUserId' | 'memberRole'>): Promise<RecordScope> {
  if (!user.actualUserId || user.actualUserId === user.userId) return ALL_SCOPE
  return scopeForMember(user.userId, user.actualUserId, user.memberRole || 'viewer')
}

/**
 * Scope of a public API call: a dashboard session → its member; an API key
 * created by a team member (api_keys.created_by, migration 048) → that
 * member's scope ("member-scoped key"); the owner's keys → all.
 */
export async function apiRecordScope(auth: Pick<ApiKeyAuth, 'userId' | 'via' | 'actualUserId' | 'memberRole' | 'createdBy'>): Promise<RecordScope> {
  if (auth.via === 'jwt') {
    if (!auth.actualUserId) return ALL_SCOPE
    return scopeForMember(auth.userId, auth.actualUserId, auth.memberRole || 'viewer')
  }
  if (auth.via === 'api_key' && auth.createdBy && auth.createdBy !== auth.userId) {
    try {
      const { data } = await supabaseAdmin().from('team_members').select('role')
        .eq('owner_id', auth.userId).eq('user_id', auth.createdBy).eq('status', 'active').limit(1)
      const role = (data?.[0] as { role?: string } | undefined)?.role
      const r = role === 'admin' || role === 'agent' || role === 'viewer' ? role : 'viewer'
      return scopeForMember(auth.userId, auth.createdBy, r)
    } catch {
      return ALL_SCOPE
    }
  }
  return ALL_SCOPE
}

/** Drops cached scopes of an account (after teams / scopes change). */
export function forgetScopes(ownerId: string) {
  cache.forEach((_, k) => { if (k.startsWith(ownerId + ':')) cache.delete(k) })
}

const TABLES: Record<ScopedEntity, { table: string; owner: string }> = {
  deal: { table: 'crm_deals', owner: 'user_id' },
  contact: { table: 'contacts', owner: 'user_id' },
  task: { table: 'crm_tasks', owner: 'user_id' },
  ticket: { table: 'helpdesk_tickets', owner: 'user_id' },
  order: { table: 'commerce_orders', owner: 'user_id' },
  appointment: { table: 'appointments', owner: 'user_id' },
  conversation: { table: 'conversation_assignments', owner: 'owner_id' },
  quote: { table: 'quotes', owner: 'user_id' },
}

/**
 * Whether the record `id` is visible to the scope (one small lookup, only for
 * restricted scopes). "all" → true without any query. A record that does not
 * exist → true, so the caller's own "not found" handling answers.
 */
export async function recordVisible(scope: RecordScope, ownerId: string, entity: ScopedEntity, id: string): Promise<boolean> {
  if (scope.mode === 'all') return true
  const t = TABLES[entity]
  const cols = SCOPE_COLUMNS[entity]
  try {
    const { data, error } = await supabaseAdmin().from(t.table).select(cols.join(', ')).eq(t.owner, ownerId).eq('id', id).maybeSingle()
    if (error) return false
    if (!data) return true
    return rowInScope(scope, data as unknown as Record<string, unknown>, cols)
  } catch {
    return false
  }
}

export const OUT_OF_SCOPE = { error: 'Not found', code: 'not_found' } as const

/**
 * One-line guard for detail endpoints: true when the record exists but the
 * caller's scope does not include it (answer 404, as if it did not exist).
 */
export async function outOfScope(user: Pick<JWTPayload, 'userId' | 'actualUserId' | 'memberRole'>, entity: ScopedEntity, id: string): Promise<boolean> {
  const scope = await recordScopeFor(user)
  return !(await recordVisible(scope, user.userId, entity, id))
}

/** Same for /api/v1 callers (API key or session). */
export async function apiOutOfScope(auth: Pick<ApiKeyAuth, 'userId' | 'via' | 'actualUserId' | 'memberRole' | 'createdBy'>, entity: ScopedEntity, id: string): Promise<boolean> {
  const scope = await apiRecordScope(auth)
  return !(await recordVisible(scope, auth.userId, entity, id))
}
