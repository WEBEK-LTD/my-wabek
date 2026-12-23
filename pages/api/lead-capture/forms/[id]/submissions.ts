import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuid } from '@/lib/lead-capture/core'
import { check, requireLeadCapture, sendError, submissionOut } from '@/lib/lead-capture/server'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/lead-capture/forms/:id/submissions?before=<ISO date>&limit=50
 *   → { submissions: [{ …, contact: { id, name, phone } }], next_before }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireLeadCapture(req, res, { feature: 'allow_lead_forms' })
  if (!ctx) return
  const { db, userId } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50))
  const before = Date.parse(String(req.query.before || ''))
  try {
    const form = check(await db.from('lead_forms').select('id').eq('id', id).eq('user_id', userId).maybeSingle())
    if (!form) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
    const access = await recordAccess(ctx.user)
    let q = applyContactAccess(db.from('lead_form_submissions').select(innerContact('*, contacts(id, name, phone)', access)).eq('form_id', id).eq('user_id', userId), access)
    if (Number.isFinite(before)) q = q.lt('created_at', new Date(before).toISOString())
    const rows = (check(await q.order('created_at', { ascending: false }).limit(limit)) || []) as unknown as Record<string, unknown>[]
    return res.status(200).json({
      submissions: rows.map(submissionOut),
      next_before: rows.length === limit ? rows[rows.length - 1].created_at : null,
    })
  } catch (e) {
    return sendError(res, e)
  }
}
