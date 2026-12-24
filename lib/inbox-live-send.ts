// A message a person sends by hand (inbox, app, contact page, products from the
// customer panel) belongs to a contact and to a conversation of the team inbox.
// The send itself (lib/wa-smart-send) only stores the message. Server-only.
import { v4 as uuidv4 } from 'uuid'
import { supabaseAdmin } from './supabase'
import type { JWTPayload } from './auth'
import { ownsContact } from './inbox-access'
import { branchScope } from './crm-branches/scope'
import { recordContactSource } from './crm/source'
import { recordScopeFor } from './governance/scope'
import { emitWebhookEvent } from './outgoing-webhooks'
import { phoneVariants } from './wa-smart-send'

type Db = ReturnType<typeof supabaseAdmin>
type Person = Pick<JWTPayload, 'userId' | 'actualUserId' | 'memberRole'>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The contact a message goes to: `contactId` when it is this account's, else the one saved with that number. */
export async function liveContact(db: Db, ownerId: string, to: string, contactId?: unknown): Promise<string | null> {
  if (typeof contactId === 'string' && UUID_RE.test(contactId) && await ownsContact(db, ownerId, contactId)) return contactId
  // The digits of a JID (…@lid) are an id, not a phone number: only the exact value counts.
  const { data } = await db.from('contacts').select('id').eq('user_id', ownerId)
    .in('phone', to.includes('@') ? [to] : phoneVariants(to)).order('created_at').limit(1)
  return (data?.[0]?.id as string | undefined) || null
}

/** Contact for a number nobody saved yet. A member limited to own records or branches must find it again. */
async function createContact(db: Db, user: Person, to: string): Promise<string | null> {
  const phone = to.includes('@') ? '' : to.replace(/\D/g, '')
  if (phone.length < 7) return null
  const [scope, branches] = await Promise.all([recordScopeFor(user), branchScope(db, user.userId, user)])
  const id = uuidv4()
  const { error } = await db.from('contacts').insert({
    id, user_id: user.userId, phone, tags: [],
    ...(scope.mode === 'all' ? {} : { owner_id: user.actualUserId }),
    ...(branches ? { branch_id: branches[0] } : {}),
  })
  if (error) {
    const existing = await liveContact(db, user.userId, to) // saved at the same moment
    if (!existing) console.error('[live_chat] contact insert failed:', error.message)
    return existing
  }
  await emitWebhookEvent(user.userId, 'contact_created', { contact_id: id, phone, name: null, source: 'dashboard' })
  await recordContactSource(db, user.userId, [id], 'manual')
  return id
}

/** Taken before sending, for fileLiveSend. The clock of the database may be a little behind. */
export const sendStart = (): string => new Date(Date.now() - 5000).toISOString()

/**
 * After a successful send: the message gets its contact, and the conversation on
 * that number moves up and counts as read, or is started. Status, priority and
 * assignee of an existing conversation stay. Never throws: the message is out.
 * `since` (sendStart) finds a message WhatsApp gave no id.
 */
export async function fileLiveSend(
  db: Db, user: Person, p: { instanceId: string; to: string; contactId: string | null; messageId?: string | null; since: string }
): Promise<{ contact_id: string | null; conversation_id: string | null }> {
  let contactId = p.contactId
  try {
    if (!contactId) {
      contactId = await createContact(db, user, p.to)
      if (!contactId) return { contact_id: null, conversation_id: null }
      const sent = db.from('messages').update({ contact_id: contactId })
        .eq('user_id', user.userId).eq('instance_id', p.instanceId).is('contact_id', null)
      const { error } = await (p.messageId ? sent.eq('wa_message_id', p.messageId) : sent.eq('to_phone', p.to.replace(/\D/g, '')).gte('created_at', p.since))
      if (error) console.error('[live_chat] message not attached to its contact:', error.message)
    }
    const key = { owner_id: user.userId, contact_id: contactId, instance_id: p.instanceId }
    const now = new Date().toISOString()
    const moveUp = () => db.from('conversation_assignments').update({ last_message_at: now, last_read_at: now, updated_at: now }).match(key).select('id')
    let r = await moveUp()
    if (!r.error && !r.data?.length) {
      const started = await db.from('conversation_assignments').insert({ id: uuidv4(), ...key, last_message_at: now, last_read_at: now }).select('id')
      r = started.error?.code === '23505' ? await moveUp() : started // the customer wrote at the same moment
    }
    if (r.error) throw new Error(r.error.message)
    return { contact_id: contactId, conversation_id: r.data?.[0]?.id || null }
  } catch (e) {
    console.error('[live_chat] sent message not filed in the inbox:', (e as Error)?.message)
    return { contact_id: contactId, conversation_id: null }
  }
}
