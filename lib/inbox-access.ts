// Server-only helpers for tenant / team-member scoping in the inbox APIs.
import { supabaseAdmin } from './supabase'

type Db = ReturnType<typeof supabaseAdmin>

/**
 * Which WhatsApp instances (inboxes) the acting user may access.
 *   Owner, or a member not limited to some numbers → null (no restriction)
 *   Member limited to some numbers (Team → Inboxes) → only those instance ids,
 *     [] when none of them is left; never a conversation without a number
 *     (another channel, or a number that was deleted)
 * Throws when it cannot be read: unknown must never look like "all numbers".
 */
export async function getAllowedInstances(db: Db, actingUserId: string, ownerId: string): Promise<string[] | null> {
  if (actingUserId === ownerId) return null
  const { data: rows, error } = await db.from('team_member_instances').select('instance_id').eq('member_user_id', actingUserId)
  if (error) throw new Error(`numbers of a team member: ${error.message}`)
  if (rows?.length) return rows.map(r => r.instance_id as string)
  // select('*'): numbers_limited only exists after migration 404.
  const { data: member, error: memberErr } = await db.from('team_members').select('*')
    .eq('owner_id', ownerId).eq('user_id', actingUserId).eq('status', 'active')
  if (memberErr) throw new Error(`numbers of a team member: ${memberErr.message}`)
  return (member || []).some(m => m.numbers_limited) ? [] : null
}

/**
 * Team members limited to some numbers (Team → Inboxes) may not use the others.
 * Owners and unrestricted members always may.
 */
export async function memberMayUseInstance(db: Db, user: { userId: string; actualUserId?: string }, instanceId: string): Promise<boolean> {
  if (!user.actualUserId) return true
  const allowed = await getAllowedInstances(db, user.actualUserId, user.userId)
  return !allowed || allowed.includes(instanceId)
}

/** A member limited to some numbers may use the number they just connected. */
export async function grantNewNumber(db: Db, user: { userId: string; actualUserId?: string }, instanceId: string): Promise<void> {
  if (!user.actualUserId) return
  const allowed = await getAllowedInstances(db, user.actualUserId, user.userId)
  if (!allowed || allowed.includes(instanceId)) return
  const { error } = await db.from('team_member_instances')
    .upsert({ member_user_id: user.actualUserId, instance_id: instanceId }, { onConflict: 'member_user_id,instance_id', ignoreDuplicates: true })
  if (error) console.error(`[inbox-access] ${instanceId} not given to the member who connected it:`, error.message)
}

/** True if `instanceId` belongs to `ownerId` and the acting user may use it. */
export async function canUseInstance(db: Db, ownerId: string, instanceId: string, allowed: string[] | null): Promise<boolean> {
  if (allowed && !allowed.includes(instanceId)) return false
  const { data } = await db.from('whatsapp_instances').select('id').eq('id', instanceId).eq('user_id', ownerId).maybeSingle()
  return !!data
}

/** True if `contactId` belongs to `ownerId`. */
export async function ownsContact(db: Db, ownerId: string, contactId: string): Promise<boolean> {
  const { data } = await db.from('contacts').select('id').eq('id', contactId).eq('user_id', ownerId).maybeSingle()
  return !!data
}

/** A conversation may be assigned to the owner or to one of the owner's team members / sub-accounts. */
export async function isValidAssignee(db: Db, ownerId: string, assigneeId: string): Promise<boolean> {
  if (assigneeId === ownerId) return true
  const { data: tm } = await db.from('team_members').select('id').eq('owner_id', ownerId).eq('user_id', assigneeId).limit(1).maybeSingle()
  if (tm) return true
  const { data: sub } = await db.from('users').select('id').eq('id', assigneeId).eq('sub_account_of', ownerId).maybeSingle()
  return !!sub
}

/**
 * Create-or-update the conversation for (owner, contact, instance).
 * Migration 022 replaced the old UNIQUE(owner_id, contact_id) with
 * UNIQUE(owner_id, contact_id, instance_id) — NULL instance_ids never conflict,
 * so `upsert(onConflict: 'owner_id,contact_id')` no longer works. This does an
 * explicit select-then-update/insert and never rewrites an existing row's id.
 * Without a number it is the contact's WhatsApp conversation that has none:
 * conversations on other channels have no number either.
 */
export async function saveConversationAssignment(
  db: Db,
  row: Record<string, unknown> & { owner_id: string; contact_id: string; instance_id?: string | null }
): Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }> {
  const instanceId = row.instance_id || null
  let q = db.from('conversation_assignments').select('id')
    .eq('owner_id', row.owner_id).eq('contact_id', row.contact_id)
  q = instanceId ? q.eq('instance_id', instanceId) : q.is('instance_id', null).eq('channel', 'whatsapp')
  const { data: existing, error: findErr } = await q.order('updated_at', { ascending: false }).limit(1)
  if (findErr) return { data: null, error: findErr }

  const fields: Record<string, unknown> = { ...row }
  delete fields.id
  const existingId = existing?.[0]?.id as string | undefined
  if (existingId) {
    const { data, error } = await db.from('conversation_assignments')
      .update(fields).eq('id', existingId).select().single()
    return { data, error }
  }
  const { data, error } = await db.from('conversation_assignments')
    .insert({ ...row, instance_id: instanceId }).select().single()
  return { data, error }
}

/**
 * A message moved the conversation of a contact on one number or one channel
 * account: created when missing, else brought to the top and, with `reopen`
 * (the customer wrote), opened again unless it is in Spam. Priority, assignee,
 * tags and notes belong to the team and are never written on an existing row.
 */
export async function touchConversation(
  db: Db,
  key: { owner_id: string; contact_id: string } & ({ instance_id: string } | { instance_id: null; channel: string; channel_account_id: string }),
  opts: { reopen: boolean }
): Promise<string | null> {
  const now = new Date().toISOString()
  const times = { last_message_at: now, last_activity: now, updated_at: now }
  const find = async () => {
    const q = db.from('conversation_assignments').select('id, status').eq('owner_id', key.owner_id).eq('contact_id', key.contact_id)
    const { data } = await (key.instance_id === null ? q.eq('channel_account_id', key.channel_account_id) : q.eq('instance_id', key.instance_id)).maybeSingle()
    return data as { id: string; status: string } | null
  }
  let existing = await find()
  if (!existing) {
    const { data, error } = await db.from('conversation_assignments').insert({ ...key, status: 'open', priority: 'normal', ...times }).select('id').maybeSingle()
    if (!error && data) return data.id as string
    existing = await find() // created concurrently
    if (!existing) { console.error('[inbox] conversation insert failed:', error?.message); return null }
  }
  const reopen = opts.reopen && existing.status !== 'open' && existing.status !== 'spam'
  const { error } = await db.from('conversation_assignments').update({ ...times, ...(reopen ? { status: 'open', resolved_at: null } : {}) }).eq('id', existing.id)
  if (error) console.error('[inbox] conversation update failed:', error.message)
  return existing.id
}
