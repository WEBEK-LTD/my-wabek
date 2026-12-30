import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuidLike, mergePlan, type MergeableContact } from '@/lib/crm/core'
import { crmDbError, requireCrm } from '@/lib/crm/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'
import { keepWaUserId } from '@/lib/wa-inbound/contact'

/**
 * POST /api/crm/duplicates/merge (Pro) { primary_id, merge_ids: uuid[] (≤ 10) }
 * Each contact in merge_ids is folded into primary_id in its own transaction
 * (crm_merge_contacts): every row that points at it moves over; empty details
 * are filled, tags and custom fields combined; the number WhatsApp can reach
 * and an opt-out / block are kept; the merged contact is deleted and logged on
 * the primary's timeline.
 * Only contacts in the person's own lists (record access, branches) are merged.
 * → { contact, merged: number }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res, { write: true, feature: 'allow_crm_dedupe' })
  if (!ctx) return
  const { db, ownerId } = ctx
  const b = (req.body || {}) as Record<string, unknown>
  const primaryId = b.primary_id
  const others = Array.isArray(b.merge_ids) ? Array.from(new Set(b.merge_ids.filter(isUuidLike))).filter(id => id !== primaryId) : []
  if (!isUuidLike(primaryId) || !others.length || others.length > 10) return res.status(400).json({ error: 'primary_id and merge_ids (1–10) required', code: 'invalid_merge' })
  let merged = 0
  try {
    const access = await recordAccess(ctx.user)
    for (const otherId of others) {
      const { data: rows, error } = await applyAccess(db.from('contacts').select('*').eq('user_id', ownerId).in('id', [primaryId, otherId]), access, 'contact')
      if (error) return crmDbError(res, error, 'merge load')
      const primary = rows?.find(r => r.id === primaryId) as MergeableContact | undefined
      const other = rows?.find(r => r.id === otherId) as MergeableContact | undefined
      if (!primary) return res.status(404).json({ error: 'Contact not found' })
      if (!other) continue
      const patch = mergePlan(primary, other)
      const { error: mErr } = await db.rpc('crm_merge_contacts', { p_owner: ownerId, p_primary: primaryId, p_other: otherId, p_by: ctx.actorId, p_patch: patch })
      if (mErr) return crmDbError(res, mErr, 'merge')
      await keepWaUserId(db, ownerId, primary, other)
      merged++
    }
    const { data: contact } = await db.from('contacts').select('*').eq('id', primaryId).eq('user_id', ownerId).maybeSingle()
    return res.status(200).json({ contact, merged })
  } catch (e) {
    return crmDbError(res, e, 'merge')
  }
}
