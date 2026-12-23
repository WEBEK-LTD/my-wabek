import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { memberPhone } from '@/lib/wa-groups/core'
import { existingPhones, fetchMembers, usableInstance } from '@/lib/wa-groups/server'
import { loadGroup, waServerError } from '@/lib/wa-groups/api'
import { recordAccess } from '@/lib/governance/scope'

// GET /api/wa-groups/:id/members — live member list (from WhatsApp) with
// which members are already contacts. Members who hide their number (LID
// only) are counted but cannot be exported.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_wa_groups' })
  if (!ctx) return
  const group = await loadGroup(ctx, res, req.query.id)
  if (!group) return
  let members
  try { members = await fetchMembers(group.instance_id, group.jid) } catch (e) { return waServerError(res, e) }
  try {
    // The number itself is a member too, but never a contact to add.
    const own = String((await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, group.instance_id))?.phone_number || '').replace(/\D/g, '')
    const others = members.filter(m => !own || memberPhone(m) !== own)
    const withPhone = others.map(m => ({ phone: memberPhone(m), admin: m.admin })).filter((m): m is { phone: string; admin: string | null } => !!m.phone)
    const known = await existingPhones(ctx.db, await recordAccess(ctx.user), withPhone.map(m => m.phone))
    return res.status(200).json({
      total: members.length,
      hidden: others.length - withPhone.length,
      members: withPhone.map(m => {
        const c = known.get(m.phone)
        return { phone: m.phone, admin: m.admin, contact_id: c && !c.hidden ? c.id : null }
      }),
    })
  } catch (e) {
    return chDbError(res, e, 'members')
  }
}
