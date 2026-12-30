// The contact behind an incoming WhatsApp message (Cloud API and QR webhooks).
import { v4 as uuidv4 } from 'uuid'
import type { supabaseAdmin } from '@/lib/supabase'
import { hiddenPhone } from '@/lib/channels/types'
import { canUseWhatsApp } from '@/lib/channels/phone-display'

type Db = ReturnType<typeof supabaseAdmin>
export interface InboundContact { id: string; phone: string; name: string | null; is_blocked: boolean | null }

/**
 * Finds or creates the contact; `name` (the WhatsApp profile name) only fills an
 * empty one. `lid` is the hidden id ("…@lid") WhatsApp gives instead of some
 * numbers: a contact saved under it before the number was known gets the
 * number, or is merged into the contact that already has it.
 *
 * `waUserId` is Meta's id of the person (official numbers). `phone` is then the
 * number, or hiddenPhone(waUserId) when Meta leaves the number out: a contact
 * whose number came with this id before is found by it.
 *
 * Throws when the database does not answer, so that the webhook can ask for the
 * message again instead of saving it without a contact.
 */
export async function inboundContact(db: Db, userId: string, p: { phone: string; lid?: string | null; waUserId?: string | null; name?: string | null }): Promise<{ contact: InboundContact; created: boolean }> {
  const hiddenId = p.lid || (p.waUserId ? hiddenPhone(p.waUserId) : null)
  const lid = hiddenId && hiddenId !== p.phone ? hiddenId : null
  const columns = p.waUserId ? 'id, phone, name, is_blocked, wa_user_id' : 'id, phone, name, is_blocked'
  type Row = InboundContact & { wa_user_id?: string | null }
  const find = async () => {
    const mine = () => db.from('contacts').select(columns).eq('user_id', userId)
    const [byPhone, byId] = await Promise.all([
      mine().in('phone', lid ? [p.phone, lid] : [p.phone]),
      p.waUserId && !lid ? mine().eq('wa_user_id', p.waUserId).order('created_at').limit(5) : null,
    ])
    const error = byPhone.error || byId?.error
    if (error) throw new Error(`contact lookup failed: ${error.message}`)
    const rows = (byPhone.data || []) as unknown as Row[]
    const numbered = ((byId?.data || []) as unknown as Row[]).find(r => canUseWhatsApp(r.phone))
    if (numbered) return { known: numbered, hidden: rows.find(r => r.id !== numbered.id) }
    return { known: rows.find(r => r.phone === p.phone), hidden: rows.find(r => r.phone === lid) }
  }

  const { known, hidden } = await find()
  const contact = known || hidden
  if (contact) {
    const patch: Partial<Row> = {}
    if (!known?.name && !hidden?.name && p.name) patch.name = p.name
    if (p.waUserId && contact.wa_user_id !== p.waUserId) patch.wa_user_id = p.waUserId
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

  const { data, error } = await db.from('contacts').insert({ id: uuidv4(), user_id: userId, phone: p.phone, name: p.name || null, tags: [], ...(p.waUserId ? { wa_user_id: p.waUserId } : {}) })
    .select('id, phone, name, is_blocked').maybeSingle()
  if (data) return { contact: data as InboundContact, created: true }
  const again = (await find()).known // saved by another message of the same person in the meantime
  if (!again) throw new Error(`contact not saved: ${error?.message}`)
  return { contact: again, created: false }
}

/** After a merge (crm_merge_contacts): messages that name `other` only by Meta's id belong to `primary` now. */
export async function keepWaUserId(db: Db, userId: string, primary: { id: string; wa_user_id?: string | null }, other: { wa_user_id?: string | null }): Promise<void> {
  if (primary.wa_user_id || !other.wa_user_id) return
  const { error } = await db.from('contacts').update({ wa_user_id: other.wa_user_id }).eq('id', primary.id).eq('user_id', userId)
  if (error) console.error('[wa-inbound] WhatsApp id of a merged contact not kept:', error.message)
}

/** Meta gave a customer another id (they changed their number): the next message must find the same contact. */
export async function renameWaUser(db: Db, userId: string, id: { from: string; to: string }): Promise<void> {
  const now = new Date().toISOString()
  for (const [column, from, to] of [['phone', hiddenPhone(id.from), hiddenPhone(id.to)], ['wa_user_id', id.from, id.to]]) {
    const { error } = await db.from('contacts').update({ [column]: to, updated_at: now }).eq('user_id', userId).eq(column, from)
    // 23505: they already wrote under the new id and have a contact of their own.
    if (error && error.code !== '23505') throw new Error(`contact id not changed: ${error.message}`)
  }
}
