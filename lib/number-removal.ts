// Deleting a WhatsApp number without losing what was done with it, and giving
// everything back when the account connects the same phone again (migration
// 412). Server-side only.
import { supabaseAdmin } from './supabase'
import { callWAServer } from './wa-web'
import { isMissingDbObject } from './db-compat'

type Db = ReturnType<typeof supabaseAdmin>

/** Rows moved per call: well under the time limit of one database request. */
const MOVE_BATCH = 5000

export interface NumberImpact {
  campaigns_running: number
  campaigns_scheduled: number
  automations: number
  chatbots: number
  ai_replies: boolean
  conversations: number
}

/** What deleting this number stops, for the confirmation dialog. */
export async function numberImpact(db: Db, ownerId: string, instanceId: string): Promise<NumberImpact> {
  const count = async (q: PromiseLike<{ count: number | null; error: { message: string } | null }>) => {
    const { count: n, error } = await q
    if (error) throw new Error(error.message)
    return n || 0
  }
  const head = { count: 'exact' as const, head: true }
  const campaigns = (status: string) => count(db.from('campaigns').select('id', head).eq('user_id', ownerId).eq('instance_id', instanceId).eq('status', status))
  const [campaigns_running, campaigns_scheduled, automations, chatbots, ai, agent, conversations] = await Promise.all([
    campaigns('running'),
    campaigns('scheduled'),
    count(db.from('automation_flows').select('id', head).eq('user_id', ownerId).eq('instance_id', instanceId).eq('is_active', true)),
    count(db.from('chatbot_flows').select('id', head).eq('user_id', ownerId).eq('instance_id', instanceId).eq('is_active', true)),
    count(db.from('ai_settings').select('id', head).eq('user_id', ownerId).eq('instance_id', instanceId).eq('is_enabled', true)),
    count(db.from('ai_agent_configs').select('id', head).eq('user_id', ownerId).eq('instance_id', instanceId).eq('enabled', true)),
    count(db.from('conversation_assignments').select('id', head).eq('owner_id', ownerId).eq('instance_id', instanceId)),
  ])
  return { campaigns_running, campaigns_scheduled, automations, chatbots, ai_replies: ai + agent > 0, conversations }
}

export interface NumberRemoval {
  phone_number: string | null
  display_name: string | null
  instance_type: string | null
  campaigns_paused: number
  automations_off: number
  chatbots_off: number
  conversations: number
}

/**
 * Deletes one number of the account; null when it has no such number. Throws
 * when it could not be deleted: then nothing has changed.
 *
 * The number is gone from every list as soon as the first call returns. Moving
 * a long message history and ending the QR session may take longer and are
 * finished by finishNumberRemovals().
 */
export async function removeNumber(p: { ownerId: string; instanceId: string; byUserId?: string | null; budgetMs?: number }): Promise<NumberRemoval | null> {
  const deadline = Date.now() + (p.budgetMs ?? 3_000)
  const { data, error } = await supabaseAdmin().rpc('remove_whatsapp_number', { p_owner: p.ownerId, p_instance: p.instanceId, p_by: p.byUserId || null })
  if (error) throw new Error(error.message)
  const removal = data as NumberRemoval | null
  if (!removal) return null
  try {
    if (removal.instance_type === 'wa_web') await endRemovedSession(p.instanceId)
    await moveHistory(p.instanceId, deadline)
  } catch (e) {
    console.error(`[number-removal] ${p.instanceId}: the rest follows in the background:`, (e as Error)?.message)
  }
  return removal
}

/** Log the QR session of a deleted number out, or it keeps running (and receiving) on the QR server. */
async function endRemovedSession(instanceId: string): Promise<void> {
  if (!process.env.WA_WEB_SERVER_URL) return
  await callWAServer(`/instance/${instanceId}`, undefined, { method: 'DELETE', timeoutMs: 6000 })
  await supabaseAdmin().from('whatsapp_numbers_removed').update({ session_open: false }).eq('id', instanceId)
}

async function moveHistory(id: string, deadline: number): Promise<number> {
  const db = supabaseAdmin()
  let moved = 0
  while (Date.now() < deadline) {
    const { data, error } = await db.rpc('move_number_history', { p_id: id, p_limit: MOVE_BATCH })
    if (error) throw new Error(error.message)
    moved += Number(data) || 0
    if ((Number(data) || 0) < MOVE_BATCH) break
  }
  return moved
}

/** Everything a number had before it was deleted belongs to `instanceId` again when the phone is the same. */
export async function attachRemovedNumber(ownerId: string, instanceId: string): Promise<{ conversations: number; campaigns: number; automations: number; ai: boolean } | null> {
  const { data, error } = await supabaseAdmin().rpc('attach_removed_number', { p_owner: ownerId, p_instance: instanceId })
  if (error) {
    console.error(`[number-removal] history of ${instanceId} not attached:`, error.message)
    return null
  }
  const back = data as { removed_ids: string[]; conversations: number; campaigns: number; automations: number; ai: boolean } | null
  if (!back) return null
  const deadline = Date.now() + 3000
  for (const id of back.removed_ids || []) {
    try { await moveHistory(id, deadline) } catch (e) { console.error(`[number-removal] ${id}: the rest follows in the background:`, (e as Error)?.message) }
  }
  return back
}

export interface RemovedNumber { id: string; display_name: string | null; phone_number: string | null; instance_type: string | null; removed_at: string }

/** Names of deleted numbers by their old id, for the history made with them. Without `ids`: all of the account that did not come back. */
export async function removedNumbers(db: Db, ownerId: string, ids?: string[]): Promise<Map<string, RemovedNumber>> {
  if (ids && !ids.length) return new Map()
  let q = db.from('whatsapp_numbers_removed').select('id, display_name, phone_number, instance_type, removed_at').eq('user_id', ownerId)
  q = ids ? q.in('id', ids) : q.is('restored_to', null)
  const { data, error } = await q.order('removed_at', { ascending: false }).limit(200)
  if (error && !isMissingDbObject(error)) console.error('[number-removal] names of removed numbers:', error.message)
  return new Map(((data || []) as RemovedNumber[]).map(n => [n.id, n]))
}

/** Adds `former_number` to rows whose number was deleted (null for all others). */
export async function withFormerNumbers<T extends { instance_id?: string | null; former_instance_id?: string | null }>(
  db: Db, ownerId: string, rows: T[],
): Promise<Array<T & { former_number: RemovedNumber | null }>> {
  const formerId = (r: T) => (r.instance_id ? '' : r.former_instance_id || '')
  const names = await removedNumbers(db, ownerId, Array.from(new Set(rows.map(formerId).filter(Boolean))))
  return rows.map(r => ({ ...r, former_number: names.get(formerId(r)) || null }))
}

/** PostgREST filter: rows of one number, also when it was deleted (its messages are moved after its row is gone). */
export const ofFormerNumber = (id: string) => `former_instance_id.eq.${id},instance_id.eq.${id}`

/**
 * Cron: finish what did not fit into the request that deleted or restored a
 * number. Also looks again at the last hour, for messages that were being saved
 * at that moment and still carry the old number.
 */
export async function finishNumberRemovals(budgetMs = 12_000): Promise<{ numbers: number; moved: number; sessions: number }> {
  const deadline = Date.now() + budgetMs
  const db = supabaseAdmin()
  const hourAgo = new Date(Date.now() - 3600_000).toISOString()
  const { data, error } = await db.from('whatsapp_numbers_removed').select('id, session_open')
    .or(`history_moved_at.is.null,session_open.eq.true,removed_at.gte.${hourAgo},restored_at.gte.${hourAgo}`)
    .order('removed_at', { ascending: true }).limit(200)
  if (error) throw new Error(error.message)
  let moved = 0, sessions = 0
  for (const r of data || []) {
    if (Date.now() >= deadline) break
    try {
      moved += await moveHistory(r.id, deadline)
    } catch (e) { console.error(`[number-removal] history of ${r.id}:`, (e as Error)?.message) }
  }
  for (const r of process.env.WA_WEB_SERVER_URL ? data || [] : []) {
    if (!r.session_open) continue
    if (Date.now() >= deadline) break
    try {
      await endRemovedSession(r.id)
      sessions++
    } catch (e) {
      console.error(`[number-removal] session of ${r.id} still open:`, (e as Error)?.message)
      break // the QR server does not answer: next run
    }
  }
  return { numbers: (data || []).length, moved, sessions }
}
