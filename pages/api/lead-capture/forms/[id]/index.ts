import type { NextApiRequest, NextApiResponse } from 'next'
import { underLimit } from '@/lib/onboarding/plan'
import { isUuid } from '@/lib/lead-capture/core'
import { parseFormInput, formInputErrorBody } from '@/lib/lead-capture/forms'
import { check, countActiveForms, formOut, requireLeadCapture, sendError, type FormRow } from '@/lib/lead-capture/server'

/**
 * GET    /api/lead-capture/forms/:id → { form }
 * PUT    /api/lead-capture/forms/:id { name, fields, … } | { is_active } → { form }
 * DELETE /api/lead-capture/forms/:id (submissions are deleted with it; contacts and deals stay)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PUT', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireLeadCapture(req, res, { feature: 'allow_lead_forms' })
  if (!ctx) return
  const { db, userId, plan } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
  try {
    const form = check(await db.from('lead_forms').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as FormRow | null
    if (!form) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
    if (req.method === 'GET') return res.status(200).json({ form: formOut(form) })
    if (req.method === 'DELETE') {
      check(await db.from('lead_forms').delete().eq('id', id).eq('user_id', userId))
      return res.status(200).json({ ok: true })
    }

    const body = (req.body || {}) as Record<string, unknown>
    let patch: Record<string, unknown>
    if (Object.keys(body).length === 1 && typeof body.is_active === 'boolean') patch = { is_active: body.is_active }
    else {
      const parsed = await parseFormInput(db, userId, body)
      if (!parsed.ok) return res.status(400).json(formInputErrorBody(parsed.error))
      patch = parsed.row
    }
    if (patch.is_active === true && !form.is_active && !underLimit(plan.limits.max_lead_forms, await countActiveForms(db, userId))) {
      return res.status(403).json({ error: 'Your plan does not allow more active forms. Pause a form or upgrade your plan.', code: 'plan_limit', limit: plan.limits.max_lead_forms, upgrade_required: true })
    }
    const row = check(await db.from('lead_forms').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).select('*').single()) as FormRow
    return res.status(200).json({ form: formOut(row) })
  } catch (e) {
    return sendError(res, e)
  }
}
