import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { requireMemberAccess } from '@/lib/auth'
import { exportMembers, usableInstance } from '@/lib/wa-groups/server'
import { isWaServerError, loadGroup, waServerError } from '@/lib/wa-groups/api'
import { recordAccess } from '@/lib/governance/scope'

// POST /api/wa-groups/:id/export { consent: true, note?, tag_existing?, phones?: string[] }
// Members → contacts tagged "group: <subject>", with the consent recorded on
// each contact (variables.wa_group_consent) and in wa_group_exports. Needs
// edit rights on channels AND contacts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_wa_groups', write: true })
  if (!ctx) return
  if (!(await requireMemberAccess(req, res, 'contacts', { write: true }))) return
  const group = await loadGroup(ctx, res, req.query.id)
  if (!group) return
  const b = (req.body || {}) as Record<string, unknown>
  if (b.consent !== true) return res.status(400).json({ error: 'Confirm that these members agreed to be contacted', code: 'consent_required' })
  const only = Array.isArray(b.phones) ? b.phones.filter((p): p is string => typeof p === 'string').slice(0, 5000) : null
  const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 300) : null
  try {
    const inst = await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, group.instance_id)
    const r = await exportMembers(ctx.db, {
      ownerId: ctx.ownerId, actorId: ctx.actorId, access: await recordAccess(ctx.user), group, ownPhone: inst?.phone_number || null,
      tagExisting: b.tag_existing === true, only, note,
    }).catch(e => ({ thrown: e }))
    if ('thrown' in r) {
      return isWaServerError(r.thrown) ? waServerError(res, r.thrown) : chDbError(res, r.thrown, 'export')
    }
    if (!r.ok) return res.status(r.status).json(r.body)
    return res.status(200).json(r)
  } catch (e) {
    return chDbError(res, e, 'export')
  }
}
