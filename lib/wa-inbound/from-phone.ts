// QR numbers: a message somebody wrote on the phone itself (or on another
// linked device). It is shown in the conversation like an answer from the
// inbox, and the AI sees that the team took over (lib/ai-crm/staff.ts).
import type { supabaseAdmin } from '@/lib/supabase'
import { lastStaffReply, type Thread } from '@/lib/ai-crm/staff'
import { touchConversation } from '@/lib/inbox-access'
import { insertMessage } from '@/lib/message-insert'
import { arrival, isAnswerable, lateColumns } from './message'

type Db = ReturnType<typeof supabaseAdmin>

/** The greeting and the away message of the WhatsApp Business app come this soon after the customer's message. */
const AUTO_REPLY_MS = 6000
const CHAT_PAUSE_MS = 30 * 60_000

/** Nobody types that fast into a conversation they were not already in. */
async function looksAutomatic(db: Db, t: Thread, at: number): Promise<boolean> {
  const { data, error } = await db.from('messages').select('id').eq('user_id', t.userId).eq('contact_id', t.contactId).eq(t.scope, t.scopeId).eq('direction', 'inbound')
    .gte('created_at', new Date(at - AUTO_REPLY_MS).toISOString()).lte('created_at', new Date(at + AUTO_REPLY_MS).toISOString()).limit(1)
  if (error) throw error
  return !!data?.length && !(await lastStaffReply(db, t, new Date(at - CHAT_PAUSE_MS).toISOString()))
}

/**
 * Only for people who are contacts already: private chats of the phone's owner
 * stay on the phone. A photo or file is noted without the file itself.
 * Throws when the database does not answer (the QR server sends the event again).
 */
export async function messageFromPhone(
  db: Db, instance: { id: string; user_id: string },
  data: { from?: string; lid?: string; messageId?: string; type?: string; text?: string; timestamp?: number },
): Promise<boolean> {
  const ids = [data.from, data.lid].filter((x): x is string => !!x)
  const type = data.type || 'text'
  if (!ids.length || !data.messageId || (!data.text && type === 'text')) return false
  const [{ data: people, error }, { data: seen, error: seenError }] = await Promise.all([
    db.from('contacts').select('id, phone, is_blocked').eq('user_id', instance.user_id).in('phone', ids),
    db.from('messages').select('id').eq('instance_id', instance.id).eq('wa_message_id', data.messageId).limit(1),
  ])
  if (error || seenError) throw new Error(`lookup failed: ${(error || seenError)!.message}`)
  const contact = people?.find(c => c.phone === data.from) || people?.[0]
  if (!contact || contact.is_blocked || seen?.length) return false

  const thread: Thread = { userId: instance.user_id, contactId: contact.id, scope: 'instance_id', scopeId: instance.id }
  const at = Number(data.timestamp) * 1000 || Date.now()
  const automated = isAnswerable(type) && await looksAutomatic(db, thread, at)
  const late = lateColumns(arrival(data.timestamp).sentAt)
  const saved = await insertMessage({
    user_id: instance.user_id, instance_id: instance.id, contact_id: contact.id, wa_message_id: data.messageId, direction: 'outbound',
    type, content: data.text || `[${type}]`, status: 'sent',
    ...late, meta: { ...late.meta, source: 'channel_echo', ...(automated ? { automated: true } : {}) },
  })
  if (saved.duplicate) return false
  if (saved.error) throw new Error(`message save failed: ${saved.error}`)
  await touchConversation(db, { owner_id: instance.user_id, contact_id: contact.id, instance_id: instance.id }, { reopen: false })
  return true
}
