import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth, v1Form } from '@/lib/lead-capture/api-v1'
import { formOut, sendError } from '@/lib/lead-capture/server'

/**
 * GET /api/v1/lead-forms/:id → { form }   (:id = form id or public id)
 * Scope: contacts:read · plan: allow_lead_forms
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const form = await v1Form(ctx.db, ctx.userId, req.query.id)
    if (!form) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
    return res.status(200).json({ form: formOut(form) })
  } catch (e) {
    return sendError(res, e)
  }
}
