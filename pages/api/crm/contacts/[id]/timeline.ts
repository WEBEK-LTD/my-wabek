import type { NextApiRequest, NextApiResponse } from 'next'
import { memberCan } from '@/lib/auth'
import { getAllowedInstances } from '@/lib/inbox-access'
import { isUuidLike } from '@/lib/crm/core'
import { accountPeople, crmDbError, ownContact, requireCrm, str } from '@/lib/crm/server'
import { TIMELINE_KINDS, contactTimeline, type TimelineFilter } from '@/lib/crm/timeline'
import { recordAccess, recordVisible } from '@/lib/governance/scope'

/**
 * GET /api/crm/contacts/:id/timeline?before=<ISO>&only=message,note,…
 * → { events: TimelineEvent[], next_before: string | null, hidden: { messages: boolean } }
 * Message text needs Inbox view; campaign messages need Inbox or Campaigns view.
 * A member limited to some numbers gets the messages on those numbers.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const id = str(req.query.id)
  if (!isUuidLike(id)) return res.status(404).json({ error: 'Contact not found' })
  const access = await recordAccess(ctx.user)
  if (!(await recordVisible(access, 'contact', id))) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
  try {
    const contact = await ownContact(ctx.db, ctx.ownerId, id, 'id, phone, created_at')
    if (!contact) return res.status(404).json({ error: 'Contact not found' })
    const only = str(req.query.only).split(',').map(s => s.trim()).filter((s): s is TimelineFilter => (TIMELINE_KINDS as readonly string[]).includes(s))
    const canInbox = memberCan(ctx.user, 'inbox', 'GET')
    const canCampaigns = memberCan(ctx.user, 'campaigns', 'GET')
    const [people, instances] = await Promise.all([accountPeople(ctx.db, ctx.ownerId), getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId)])
    const out = await contactTimeline(ctx.db, {
      ownerId: ctx.ownerId,
      contact: contact as { id: string; phone: string; created_at: string },
      people,
      before: str(req.query.before) || null,
      only,
      canInbox,
      canCampaigns,
      instances,
      access,
    })
    return res.status(200).json({ ...out, hidden: { messages: !canInbox } })
  } catch (e) {
    return crmDbError(res, e, 'timeline')
  }
}
