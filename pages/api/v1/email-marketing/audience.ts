import type { NextApiRequest, NextApiResponse } from 'next'
import { findMemberContact, readWrite, v1DbError, v1EmailMarketing } from '@/lib/email-marketing/api-v1'
import { audienceFromQuery, memberRef, pageParams, pagination, stringList } from '@/lib/email-marketing/api-v1-core'
import { audienceComplete, cleanAudience } from '@/lib/email-marketing/core'
import { LIFECYCLE_STAGES, RFM_BUCKETS, resolveAudience, suppress } from '@/lib/email-marketing/server'
import { normEmail } from '@/lib/channels/email-transport'
import { apiRecordAccess, ownAudience, recordVisible } from '@/lib/governance/scope'

// Email marketing audience. A campaign's audience is the account's contacts with a
// valid email who did not opt out, are not blocked and are not on the suppression
// list, narrowed by segment / tags / lifecycle stage / RFM bucket. Members are added
// to and removed from tag audiences through the contact's tags.
//
// GET    ?type=all|segment|tags|lifecycle|rfm &segment_id &tags=a,b &tag_operator=any|all
//        &stages &rfm &page &limit → { members: [{contact_id, email, name}], pagination }   contacts:read
// POST   { contact_id | email | phone, email?, tags? } — set the contact's email and/or
//        add tags → { contact, added_tags, eligible, reasons }                              contacts:write
// DELETE { contact_id | email | phone, tags? } (body or query) — with tags: remove those
//        tags; without: add the contact's email to the suppression list                    contacts:write
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1EmailMarketing(req, res, { methods: ['GET', 'POST', 'DELETE'], permission: readWrite })
  if (!g) return
  const { db, ownerId } = g
  try {
    const access = await apiRecordAccess(g.auth)
    if (req.method === 'GET') {
      const spec = cleanAudience(audienceFromQuery(req.query), LIFECYCLE_STAGES, RFM_BUCKETS)
      if (!audienceComplete(spec)) return res.status(400).json({ error: 'Choose a segment, tags, stages or RFM buckets for this audience type', code: 'incomplete_audience' })
      const { page, limit } = pageParams(req.query)
      const people = await resolveAudience(db, ownerId, ownAudience(access, spec))
      return res.status(200).json({
        audience: spec,
        members: people.slice((page - 1) * limit, page * limit),
        pagination: pagination(page, limit, people.length),
      })
    }

    const src = req.method === 'DELETE' ? { ...req.query, ...g.body } as Record<string, unknown> : g.body
    const ref = memberRef(src)
    if (!ref) return res.status(400).json({ error: 'contact_id, email or phone required', code: 'invalid_target' })
    if ('email' in ref && !normEmail(ref.email)) return res.status(400).json({ error: 'Invalid email', code: 'invalid_email' })
    const tags = stringList(src.tags, 20)
    const found = await findMemberContact(db, ownerId, ref)
    const contact = found && await recordVisible(access, 'contact', found.id) ? found : null

    if (req.method === 'DELETE') {
      if (tags.length) {
        if (!contact) return res.status(404).json({ error: 'Contact not found', code: 'contact_not_found' })
        const lower = new Set(tags.map(t => t.toLowerCase()))
        const next = contact.tags.filter(t => !lower.has(String(t).toLowerCase()))
        if (next.length !== contact.tags.length) {
          const { error } = await db.from('contacts').update({ tags: next }).eq('id', contact.id).eq('user_id', ownerId)
          if (error) throw error
        }
        return res.status(200).json({ success: true, action: 'tags_removed', contact_id: contact.id, removed_tags: contact.tags.filter(t => lower.has(String(t).toLowerCase())) })
      }
      const email = normEmail('email' in ref ? ref.email : contact?.email)
      if (!email) return res.status(contact ? 400 : 404).json(contact ? { error: 'The contact has no email address', code: 'no_email' } : { error: 'Contact not found', code: 'contact_not_found' })
      await suppress(db, ownerId, email, 'manual', null, 'Removed from the audience via the API')
      return res.status(200).json({ success: true, action: 'suppressed', email, contact_id: contact?.id || null })
    }

    // POST
    if (!contact) return res.status(404).json({ error: 'Contact not found — create it first with POST /api/v1/contacts', code: 'contact_not_found' })
    const patch: Record<string, unknown> = {}
    if (src.email !== undefined && !('email' in ref)) {
      const email = normEmail(src.email)
      if (!email) return res.status(400).json({ error: 'Invalid email', code: 'invalid_email' })
      if (email !== normEmail(contact.email)) patch.email = email
    }
    const lowerHave = new Set(contact.tags.map(t => String(t).toLowerCase()))
    const added = tags.filter(t => !lowerHave.has(t.toLowerCase()))
    if (added.length) patch.tags = [...contact.tags, ...added].slice(0, 100)
    let row = contact
    if (Object.keys(patch).length) {
      const { data, error } = await db.from('contacts').update(patch).eq('id', contact.id).eq('user_id', ownerId)
        .select('id, name, email, phone, tags, opted_out, is_blocked').single()
      if (error) throw error
      row = { ...contact, ...(data as Partial<typeof contact>) }
    }
    const email = normEmail(row.email)
    let suppressed = false
    if (email) {
      const { data: sup, error } = await db.from('email_mkt_suppressions').select('id').eq('user_id', ownerId).eq('email', email).limit(1)
      if (error) throw error
      suppressed = !!sup?.length
    }
    const reasons = [
      ...(!email ? ['no_email'] : []), ...(row.opted_out ? ['opted_out'] : []), ...(row.is_blocked ? ['blocked'] : []), ...(suppressed ? ['suppressed'] : []),
    ]
    return res.status(200).json({
      success: true,
      contact: { id: row.id, name: row.name, email: row.email, tags: row.tags },
      added_tags: added, eligible: reasons.length === 0, reasons,
    })
  } catch (e) { return v1DbError(res, e, 'audience') }
}
