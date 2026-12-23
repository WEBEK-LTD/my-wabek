// Unread counts for the team inbox. Server-only.
//
// Unread = inbound messages of a conversation created after its read marker
// (conversation_assignments.last_read_at, migration 047), which any agent
// opening (or replying to) the conversation moves forward. Before 047 the old
// reading is used: inbound messages still in status 'delivered'.
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { idsInAccess, type RecordAccess } from './governance/scope'

type Db = ReturnType<typeof supabaseAdmin>

export interface UnreadRow { conversation_id: string; instance_id: string | null; contact_id: string; unread: number }

let rpcMissingUntil = 0

/** Unread per conversation (only conversations with unread > 0). Null when migration 047 is missing. */
export async function unreadByConversation(db: Db, ownerId: string, allowed: string[] | null): Promise<UnreadRow[] | null> {
  if (rpcMissingUntil > Date.now()) return null
  const { data, error } = await db.rpc('inbox_unread_counts', { p_owner: ownerId, p_instances: allowed })
  if (error) {
    if (isMissingDbObject(error) || /inbox_unread_counts|last_read_at/i.test(error.message || '')) {
      warnMissingOnce('inbox_unread_counts() (migration 047)', error)
      rpcMissingUntil = Date.now() + 5 * 60 * 1000
    } else {
      console.error('[inbox-unread] rpc failed:', error.message)
    }
    return null
  }
  return ((data || []) as Record<string, unknown>[]).map(r => ({
    conversation_id: String(r.conversation_id),
    instance_id: (r.instance_id as string | null) || null,
    contact_id: String(r.contact_id),
    unread: Number(r.unread) || 0,
  }))
}

/**
 * Unread per inbox (instance id → count) for the given instances, of the conversations the person may see.
 * `total` also has those without one of these numbers: other channels, numbers that are offline or were deleted.
 */
export async function unreadByInbox(db: Db, ownerId: string, instanceIds: string[], allowed: string[] | null, access: RecordAccess): Promise<{ counts: Record<string, number>; total: number }> {
  const out: Record<string, number> = {}
  let total = 0
  for (const id of instanceIds) out[id] = 0
  const rows = await unreadByConversation(db, ownerId, allowed)
  if (rows) {
    const seen = new Set(await idsInAccess(access, 'conversation', rows.map(r => r.conversation_id)))
    for (const r of rows) {
      if (!seen.has(r.conversation_id)) continue
      total += r.unread
      if (r.instance_id && r.instance_id in out) out[r.instance_id] += r.unread
    }
    return { counts: out, total }
  }
  // Before 047: head-only counts of inbound messages still 'delivered'.
  await Promise.all(instanceIds.map(async id => {
    const { count } = await db.from('messages').select('id', { count: 'exact', head: true })
      .eq('user_id', ownerId).eq('instance_id', id).eq('direction', 'inbound').eq('status', 'delivered')
    out[id] = count || 0
    total += out[id]
  }))
  return { counts: out, total }
}

/** Move a conversation's read marker to now (no-op before migration 047). */
export async function markConversationRead(db: Db, ownerId: string, match: { id?: string; contactId?: string; instanceId?: string | null }): Promise<void> {
  let q = db.from('conversation_assignments').update({ last_read_at: new Date().toISOString() }).eq('owner_id', ownerId)
  if (match.id) q = q.eq('id', match.id)
  else if (match.contactId) {
    q = q.eq('contact_id', match.contactId)
    if (match.instanceId) q = q.eq('instance_id', match.instanceId)
  } else return
  const { error } = await q
  if (error && !isMissingDbObject(error) && !/last_read_at/i.test(error.message || '')) console.error('[inbox-unread] mark read failed:', error.message)
}
