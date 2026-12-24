import type { NextApiRequest, NextApiResponse } from 'next'
import { findDuplicateGroups, pairKey, type DupCandidate } from '@/lib/crm/core'
import { crmDbError, requireCrm } from '@/lib/crm/server'
import { selectAll } from '@/lib/reports/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/crm/duplicates (Pro) → { groups: [{ reasons, contacts: [...] }], scanned, truncated }
 *   Probable duplicates by phone (last 9 digits), email or full name, among
 *   the newest 20,000 contacts the person may see. Pairs marked "not duplicates" are skipped.
 */
const MAX_SCAN = 20_000
const COLS = 'id, phone, name, email, tags, created_at, lifecycle_stage, lead_score, source, opted_out, is_blocked'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res, { feature: 'allow_crm_dedupe' })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const access = await recordAccess(ctx.user)
    const rows: Array<DupCandidate & Record<string, unknown>> = []
    let after: { c: string; i: string } | null = null
    const deadline = Date.now() + 7000
    for (;;) {
      let q = applyAccess(db.from('contacts').select(COLS).eq('user_id', ownerId), access, 'contact')
      if (after) q = q.or(`created_at.lt."${after.c}",and(created_at.eq."${after.c}",id.lt.${after.i})`)
      const { data, error } = await q.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000)
      if (error) return crmDbError(res, error, 'duplicates scan')
      const page = (data || []) as unknown as Array<DupCandidate & Record<string, unknown>>
      rows.push(...page)
      if (page.length < 1000 || rows.length >= MAX_SCAN || Date.now() > deadline) break
      const last = page[page.length - 1]
      after = { c: String(last.created_at), i: last.id }
    }
    const dis = await selectAll<{ contact_a: string; contact_b: string }>(db.from('crm_duplicate_dismissals').select('contact_a, contact_b').eq('user_id', ownerId).order('contact_a').order('contact_b'), 200_000)
    const dismissed = new Set(dis.map(d => pairKey(d.contact_a, d.contact_b)))
    const byId = new Map(rows.map(r => [r.id, r]))
    const groups = findDuplicateGroups(rows, dismissed)
      .map(g => ({
        reasons: g.reasons,
        // Oldest first: the suggested contact to keep.
        // A larger group comes in parts, as many as one answer can dismiss.
        contacts: g.ids.slice(0, 200).map(id => byId.get(id)!).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))),
      }))
      .sort((a, b) => b.contacts.length - a.contacts.length)
      .slice(0, 100)
    return res.status(200).json({ groups, scanned: rows.length, truncated: rows.length >= MAX_SCAN })
  } catch (e) {
    return crmDbError(res, e, 'duplicates')
  }
}
