// Request-path checks used by lib/auth.ts getAuthUser, lib/auth-flows.ts and
// lib/api-key-auth.ts. Each one is a no-op unless the account turned the
// setting on (and its plan includes it); any lookup failure → allowed, i.e.
// the behaviour before governance existed. Server-side only.
import type { NextApiRequest } from 'next'
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject, warnMissingOnce } from '../db-compat'
import { govSettings } from './settings'
import { ipAllowed } from './ip'

export function requestIp(req: NextApiRequest): string {
  const nf = req.headers['x-nf-client-connection-ip']
  if (typeof nf === 'string' && nf.trim()) return nf.trim()
  const xff = req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim()
  return xff || req.socket?.remoteAddress || ''
}

export const IP_BLOCKED_ERROR = {
  error: 'Access from this network is not allowed for this account. Ask the account owner to add your IP address.',
  code: 'ip_not_allowed',
} as const

/** IP allow-list for a session / sign-in of `ownerId`'s account. */
export async function sessionIpAllowed(req: NextApiRequest, ownerId: string, isOwner: boolean): Promise<boolean> {
  try {
    const s = await govSettings(ownerId)
    if (!s.ip_allowlist_enabled) return true
    return ipAllowed(s, requestIp(req), { isOwner })
  } catch {
    return true
  }
}

/** IP allow-list for an API-key call (only when the owner applied the list to the API). */
export async function apiIpAllowed(req: NextApiRequest, ownerId: string): Promise<boolean> {
  try {
    const s = await govSettings(ownerId)
    if (!s.ip_allowlist_enabled || !s.ip_allowlist_api) return true
    return ipAllowed(s, requestIp(req), { isOwner: false, api: true })
  } catch {
    return true
  }
}

// ── Agency workspaces (#105) ─────────────────────────────────────────────────
export interface WorkspaceAccess { role: 'admin' | 'agent' | 'viewer'; permissions: unknown; linkId: string }

const WS_TTL_MS = 15_000
const wsCache = new Map<string, { v: WorkspaceAccess | null; exp: number }>()
let wsMissingUntil = 0

/**
 * The access an agency owner has to a client account: an active, accepted
 * link and an active client account. null → no access (the session then
 * simply stays in the agency's own account).
 */
export async function workspaceAccess(agencyId: string, clientId: string): Promise<WorkspaceAccess | null> {
  if (!agencyId || !clientId || agencyId === clientId) return null
  const key = `${agencyId}:${clientId}`
  const now = Date.now()
  const hit = wsCache.get(key)
  if (hit && hit.exp > now) return hit.v
  if (wsMissingUntil > now) return null
  try {
    const db = supabaseAdmin()
    const { data, error } = await db.from('workspace_links').select('id, role, permissions')
      .eq('agency_id', agencyId).eq('client_id', clientId).eq('status', 'active').limit(1)
    if (error) {
      if (isMissingDbObject(error)) { warnMissingOnce('workspace_links (240)', error); wsMissingUntil = now + 5 * 60_000 }
      return null
    }
    const link = data?.[0] as { id: string; role: string; permissions: unknown } | undefined
    let v: WorkspaceAccess | null = null
    if (link) {
      const { data: client } = await db.from('users').select('is_active, sub_account_of').eq('id', clientId).maybeSingle()
      const c = client as { is_active?: boolean | null; sub_account_of?: string | null } | null
      if (c && c.is_active !== false && !c.sub_account_of) {
        const role = (['admin', 'agent', 'viewer'] as const).includes(link.role as 'admin') ? link.role as WorkspaceAccess['role'] : 'viewer'
        v = { role, permissions: link.permissions, linkId: link.id }
      }
    }
    wsCache.set(key, { v, exp: now + WS_TTL_MS })
    if (wsCache.size > 5000) wsCache.forEach((x, k) => { if (x.exp <= now) wsCache.delete(k) })
    return v
  } catch {
    return null
  }
}

export function forgetWorkspaceAccess(agencyId: string, clientId: string) {
  wsCache.delete(`${agencyId}:${clientId}`)
}
