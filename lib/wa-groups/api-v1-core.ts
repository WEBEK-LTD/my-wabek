// WhatsApp groups — public REST API (/api/v1/wa-groups/*): pure query parsing
// and response shaping (no DB), unit tested. Auth and handlers: ./api-v1.ts.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const first = (v: unknown): unknown => (Array.isArray(v) ? v[0] : v)

export interface GroupListQuery { instanceId: string | null; includeLeft: boolean; q: string; page: number; limit: number }

/** GET /api/v1/wa-groups ?instance_id= &include_left=1 &q= (subject contains) &page= &limit= (≤ 100, default 50). */
export function parseGroupListQuery(query: Record<string, unknown>): GroupListQuery {
  const inst = first(query.instance_id)
  const left = String(first(query.include_left) ?? '').toLowerCase()
  const q = typeof first(query.q) === 'string' ? String(first(query.q)).trim().replace(/[%_\\,()]/g, ' ').trim().slice(0, 100) : ''
  const limit = Math.min(100, Math.max(1, parseInt(String(first(query.limit) ?? '50'), 10) || 50))
  const page = Math.min(10000, Math.max(1, parseInt(String(first(query.page) ?? '1'), 10) || 1))
  return {
    instanceId: typeof inst === 'string' && UUID.test(inst) ? inst : null,
    includeLeft: left === '1' || left === 'true',
    q, page, limit,
  }
}

/** A group row as the API returns it (no internal user_id). */
export function publicGroup(r: Record<string, unknown>) {
  return {
    id: r.id, instance_id: r.instance_id, jid: r.jid, subject: r.subject ?? null, description: r.description ?? null,
    size: r.size ?? null, is_admin: r.is_admin === true, announce: r.announce === true,
    can_post: r.announce !== true || r.is_admin === true, left: !!r.left_at,
    last_message_at: r.last_message_at ?? null, synced_at: r.synced_at ?? null,
  }
}
