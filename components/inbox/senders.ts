// WhatsApp numbers of the inbox: which one a reply goes out from, and which one
// the list is filtered by. Pure: no React, no requests.

/** A connected number this person may use (GET /api/inbox/inboxes). */
export interface InboxNumber { id: string; name: string; phone_number?: string | null; type?: string | null; status?: string | null; unread?: number }

export interface ReplySender {
  /** null: nothing is sent until the agent picks a number or the conversation's own one is back. */
  id: string | null
  inbox: InboxNumber | null
  /** own · picked by the agent · own one not connected (offline) · conversation without a number (removed) */
  state: 'own' | 'picked' | 'offline' | 'removed'
}

/**
 * A reply goes out from the number the customer wrote to. While that one cannot send it
 * only goes out from a number the agent picked for this conversation: another number would
 * open a second chat on the customer's phone, and has its own 24-hour window.
 * `numbers` null: the list could not be loaded, the server decides.
 */
export function replySender(conv: { instance_id?: string | null }, numbers: InboxNumber[] | null, pickedId: string | null): ReplySender {
  const own = conv.instance_id || null
  if (!numbers) return { id: own, inbox: null, state: own ? 'own' : 'removed' }
  const ownInbox = numbers.find(i => i.id === own)
  if (ownInbox) return { id: ownInbox.id, inbox: ownInbox, state: 'own' }
  const picked = numbers.find(i => i.id === pickedId)
  if (picked) return { id: picked.id, inbox: picked, state: 'picked' }
  return { id: null, inbox: null, state: own ? 'offline' : 'removed' }
}

/**
 * The number the list is filtered by (null = all). The buttons to change it only show with two
 * or more numbers, so with fewer nothing may stay filtered. Members limited to some numbers
 * have no "All inboxes" and start on their first one.
 */
export function pickInbox(numbers: InboxNumber[], canSeeAll: boolean, wanted: string | null | undefined): string | null {
  if (numbers.length < 2) return null
  if (wanted && numbers.some(i => i.id === wanted)) return wanted
  return canSeeAll ? null : numbers[0].id
}

/** The number as a conversation row carries it. */
export const asInstance = (i: InboxNumber) => ({ id: i.id, display_name: i.name, phone_number: i.phone_number, instance_type: i.type })
