// The contact behind an incoming WhatsApp message (Cloud API and QR webhooks).
import { v4 as uuidv4 } from 'uuid'
import type { supabaseAdmin } from '@/lib/supabase'

type Db = ReturnType<typeof supabaseAdmin>
export interface InboundContact { id: string; phone: string; name: string | null; is_blocked: boolean | null }

/**
 * Finds or creates the contact; `name` (the WhatsApp profile name) only fills an
 * empty one. `lid` is the hidden id ("…@lid") WhatsApp gives instead of some
 * numbers: a contact saved under it before the number was known gets the
 * number, or is merged into the contact that already has it.
 *
 * Throws when the database does not answer, so that the webhook can ask for the
 * message again instead of saving it without a contact.
 */
export async function inboundContact(db: Db, userId: string, p: { phone: string; lid?: string | null; name?: string | null }): Promise<{ contact: InboundContact; created: boolean }> {
  const lid = p.lid && p.lid !== p.phone ? p.lid : null
  const find = async () => {
    const { data, error } = await db.from('contacts').select('id, phone, name, is_blocked')
      .eq('user_id', userId).in('phone', lid ? [p.phone, lid] : [p.phone])
    if (error) throw new Error(`contact lookup failed: ${error.message}`)
    const rows = (data || []) as InboundContact[]
    return { known: rows.find(r => r.phone === p.phone), hidden: rows.find(r => r.phone === lid) }
  }

  const { known, hidden } = await find()
  const contact = known || hidden
  if (contact) {
    const patch: Partial<InboundContact> = {}
    if (!known?.name && !hidden?.name && p.name) patch.name = p.name
    if (known && hidden) {
      // A failed merge is only logged: the message belongs to `known` either way, and the next one tries again.
      await (await import('@/lib/channels/server')).mergeInto(db, userId, known.id, hidden.id)
      contact.is_blocked = known.is_blocked || hidden.is_blocked
    } else if (hidden) patch.phone = p.phone
    if (Object.keys(patch).length) {
      const { error } = await db.from('contacts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', contact.id).eq('user_id', userId)
      if (error) console.error('[wa-inbound] number or name of a contact not saved:', error.message)
      else Object.assign(contact, patch)
    }
    return { contact, created: false }
  }

  const { data, error } = await db.from('contacts').insert({ id: uuidv4(), user_id: userId, phone: p.phone, name: p.name || null, tags: [] })
    .select('id, phone, name, is_blocked').maybeSingle()
  if (data) return { contact: data as InboundContact, created: true }
  const again = (await find()).known // saved by another message of the same person in the meantime
  if (!again) throw new Error(`contact not saved: ${error?.message}`)
  return { contact: again, created: false }
}
