// Audit trail listing / export filters (shared by the dashboard and v1 API).
import { supabaseAdmin } from '../supabase'
import { withDays } from './filter-days'

export interface AuditFilter { entity_type?: string; action?: string; actor_id?: string; entity_id?: string; q?: string; from?: string; to?: string; since?: string; before?: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SAFE = /^[a-z_]{1,40}$/

export function parseAuditFilter(q: Record<string, unknown>): AuditFilter {
  const s = (k: string) => (typeof q[k] === 'string' ? (q[k] as string).trim() : '')
  const f: AuditFilter = {}
  if (SAFE.test(s('entity_type'))) f.entity_type = s('entity_type')
  if (SAFE.test(s('action'))) f.action = s('action')
  if (UUID.test(s('actor_id'))) f.actor_id = s('actor_id')
  if (s('entity_id') && s('entity_id').length <= 100 && /^[A-Za-z0-9_-]+$/.test(s('entity_id'))) f.entity_id = s('entity_id')
  if (s('q')) f.q = s('q').replace(/[%_,()*\\]/g, ' ').trim().slice(0, 80)
  for (const k of ['from', 'to'] as const) if (/^\d{4}-\d{2}-\d{2}$/.test(s(k))) f[k] = s(k)
  return f
}

/** The filter of a request, its days in the account's time zone. */
export const auditFilter = (ownerId: string, q: Record<string, unknown>) => withDays(ownerId, parseAuditFilter(q))

export function auditQuery(ownerId: string, f: AuditFilter, select = '*', count = false) {
  let q = supabaseAdmin().from('audit_events').select(select, count ? { count: 'exact' } : undefined).eq('user_id', ownerId)
  if (f.entity_type) q = q.eq('entity_type', f.entity_type)
  if (f.action) q = q.eq('action', f.action)
  if (f.actor_id) q = q.eq('actor_id', f.actor_id)
  if (f.entity_id) q = q.eq('entity_id', f.entity_id)
  if (f.q) q = q.or(`summary.ilike.%${f.q}%,actor_label.ilike.%${f.q}%`)
  if (f.since) q = q.gte('created_at', f.since)
  if (f.before) q = q.lt('created_at', f.before)
  return q
}
