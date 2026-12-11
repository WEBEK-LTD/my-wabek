// Lead source attribution: Click-to-WhatsApp ads (#24, Cloud API `referral`)
// and tracked wa.me links (#25, "ref CODE" tag in the first message).
// The first source of a contact is its first touch (one per contact); later
// touches are kept as history.
import { extractLinkRef, type Referral } from './logic'
import { type DB, setContactSource } from './server'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

async function insertTouch(db: DB, row: Row): Promise<{ id: string; firstTouch: boolean } | null> {
  if (row.contact_id) {
    const { data, error } = await db.from('crm_attributions').insert({ ...row, first_touch: true }).select('id').maybeSingle()
    if (!error && data) return { id: data.id, firstTouch: true }
    if (error && error.code !== '23505') return null
    // 23505: either the contact already has a first touch, or this message was recorded already
  }
  const { data, error } = await db.from('crm_attributions').insert({ ...row, first_touch: false }).select('id').maybeSingle()
  if (error || !data) return null
  return { id: data.id, firstTouch: false }
}

export async function recordAdReferral(db: DB, p: { userId: string; contactId: string | null; instanceId: string; waMessageId: string | null; referral: Referral }): Promise<void> {
  const r = p.referral
  const touch = await insertTouch(db, {
    user_id: p.userId, contact_id: p.contactId, instance_id: p.instanceId, wa_message_id: p.waMessageId,
    kind: 'ctwa_ad', source_type: r.source_type, source_id: r.source_id, source_url: r.source_url, headline: r.headline,
    body: r.body, media_type: r.media_type, media_url: r.media_url, ctwa_clid: r.ctwa_clid,
    channel: r.source_type === 'post' ? 'post' : 'ad', source_label: r.headline,
  })
  if (touch?.firstTouch) await setContactSource(db, p.contactId, 'ctwa_ad', [r.headline, r.source_id].filter(Boolean).join(' · ') || null)
  // Make the ad known in the catalogue so the report can name it before a Meta sync.
  if (r.source_id && r.source_type !== 'post') {
    await db.from('crm_ads').upsert({ user_id: p.userId, ad_id: r.source_id, ad_name: r.headline }, { onConflict: 'user_id,ad_id', ignoreDuplicates: true })
  }
}

/** Records the tracked link whose tag is in `text`. Returns the link id when found. */
export async function recordLinkRef(db: DB, p: { userId: string; contactId: string | null; instanceId: string; waMessageId: string | null; text: string | null }): Promise<string | null> {
  const code = extractLinkRef(p.text)
  if (!code) return null
  const { data: link } = await db.from('crm_wa_links').select('id, channel, source_label, name').eq('user_id', p.userId).eq('code', code).maybeSingle()
  if (!link) return null
  const touch = await insertTouch(db, {
    user_id: p.userId, contact_id: p.contactId, instance_id: p.instanceId, wa_message_id: p.waMessageId,
    kind: 'wa_link', link_id: link.id, channel: link.channel, source_label: link.source_label || link.name,
  })
  if (touch?.firstTouch) await setContactSource(db, p.contactId, `wa_link:${link.channel}`, link.source_label || link.name)
  // A rep's business card link (channel 'salesperson'): the new lead goes to that rep (field team, crm/gaps).
  if (touch?.firstTouch && link.channel === 'salesperson') await (await import('@/lib/field-team/adapters')).cardLinkLead(db, { ownerId: p.userId, linkId: link.id, contactId: p.contactId })
  return link.id
}
