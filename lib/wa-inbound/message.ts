// Rules for incoming WhatsApp messages, the same in the Cloud API and the QR webhook.
import type { supabaseAdmin } from '@/lib/supabase'

type Db = ReturnType<typeof supabaseAdmin>

// A contact card, a poll, an invitation, something that cannot be shown here …
// is for the team to read: it answers no question and gets no automatic reply.
const ANSWERABLE = new Set([
  'text', 'image', 'video', 'audio', 'ptt', 'document', 'sticker', 'location', 'live_location', 'button', 'interactive', 'list', 'order',
])
export const isAnswerable = (type: string | null | undefined): boolean => ANSWERABLE.has(type || 'text')

// Cloud API: what a customer did to a message or to the account, not something they wrote.
const NOTICES = new Set(['reaction', 'system', 'request_welcome', 'edit', 'revoke', 'keep_in_chat', 'pin', 'pin_in_chat', 'poll_update'])
export const isNotice = (kind: string | null | undefined): boolean => NOTICES.has(kind || '')

const LATE_MS = 30_000
const NO_REPLY_MS = 5 * 60_000
const MAX_MS = 7 * 86_400_000 // WhatsApp delivers no older messages; older is a sample or a wrong clock

/**
 * A message that waited on the way (our server or WhatsApp was away).
 * `sentAt`: when it was written, set only when that differs from now.
 * `tooLate`: the bots stay quiet; after more than 5 minutes a person decides.
 */
export function arrival(timestamp: unknown, now = Date.now()): { sentAt?: string; tooLate: boolean } {
  const at = Number(timestamp) * 1000
  const age = now - at
  if (!(age > LATE_MS && age < MAX_MS)) return { tooLate: false }
  return { sentAt: new Date(at).toISOString(), tooLate: age > NO_REPLY_MS }
}

/** Columns of a message that arrived late. `meta.updated_at` lets open chats pick it up (api/inbox/updates). */
export function lateColumns(sentAt: string | undefined) {
  if (!sentAt) return {}
  const now = new Date().toISOString()
  return { created_at: sentAt, meta: { arrived_at: now, updated_at: now } }
}

/** A late message counts as unread also when the chat was opened after it was written. */
export async function markUnreadFrom(db: Db, p: { ownerId: string; contactId: string | null; instanceId: string; sentAt: string }): Promise<void> {
  const { error } = await db.from('conversation_assignments').update({ last_read_at: new Date(Date.parse(p.sentAt) - 1).toISOString() })
    .eq('owner_id', p.ownerId).eq('contact_id', p.contactId).eq('instance_id', p.instanceId).gte('last_read_at', p.sentAt)
  if (error) console.error('[wa-inbound] unread marker not moved:', error.message)
}

/**
 * The sender changed an earlier message: its new text replaces the old one.
 * Nothing happens when that message is not here or was written by someone
 * else (`from`: the phones / hidden ids of the sender, `waUserId`: Meta's id). Throws when the
 * database does not answer.
 */
export async function editMessage(db: Db, p: { userId: string; instanceIds: string[]; from: string[]; waUserId?: string; messageId: string; text: string }): Promise<void> {
  let { data: people, error: peopleError } = await db.from('contacts').select('id').eq('user_id', p.userId).in('phone', p.from)
  if (peopleError) throw new Error(`contact lookup failed: ${peopleError.message}`)
  if (!people?.length && p.waUserId) {
    const { data, error: idError } = await db.from('contacts').select('id').eq('user_id', p.userId).eq('wa_user_id', p.waUserId)
    if (idError) throw new Error(`contact lookup failed: ${idError.message}`)
    people = data
  }
  if (!people?.length) return
  const { data: rows, error } = await db.from('messages').select('id, meta').eq('user_id', p.userId).in('instance_id', p.instanceIds)
    .eq('wa_message_id', p.messageId).eq('direction', 'inbound').in('contact_id', people.map(c => c.id)).limit(1)
  if (error) throw new Error(`message lookup failed: ${error.message}`)
  if (!rows?.[0]) return
  const { error: failed } = await db.from('messages')
    .update({ content: p.text, meta: { ...(rows[0].meta || {}), edited: true, updated_at: new Date().toISOString() } }).eq('id', rows[0].id)
  if (failed) throw new Error(`message not updated: ${failed.message}`)
}
