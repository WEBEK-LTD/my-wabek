import type { NextApiRequest, NextApiResponse } from 'next'
import { underLimit } from '@/lib/onboarding/plan'
import { parseFormInput, formInputErrorBody } from '@/lib/lead-capture/forms'
import { check, countActiveForms, formOut, newPublicId, requireLeadCapture, sendError, type FormRow } from '@/lib/lead-capture/server'

/**
 * GET  /api/lead-capture/forms → { forms, limit, active }
 * POST /api/lead-capture/forms { name, fields, … } → { form }   (plan: allow_lead_forms, max_lead_forms active forms)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireLeadCapture(req, res, { feature: 'allow_lead_forms' })
  if (!ctx) return
  const { db, userId, actorId, plan } = ctx
  const limit = plan.limits.max_lead_forms
  try {
    if (req.method === 'GET') {
      const rows = (check(await db.from('lead_forms').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(200)) || []) as FormRow[]
      return res.status(200).json({ forms: rows.map(formOut), limit, active: rows.filter(r => r.is_active).length })
    }
    const parsed = await parseFormInput(db, userId, req.body)
    if (!parsed.ok) return res.status(400).json(formInputErrorBody(parsed.error))
    const active = parsed.row.is_active !== false
    if (active && !underLimit(limit, await countActiveForms(db, userId))) {
      return res.status(403).json({ error: 'Your plan does not allow more active forms. Pause a form or upgrade your plan.', code: 'plan_limit', limit, upgrade_required: true })
    }
    const row = check(await db.from('lead_forms').insert({
      ...parsed.row, is_active: active, user_id: userId, public_id: newPublicId(), created_by: actorId,
    }).select('*').single()) as FormRow
    return res.status(201).json({ form: formOut(row) })
  } catch (e) {
    return sendError(res, e)
  }
}
