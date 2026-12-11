import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth } from '@/lib/lead-capture/api-v1'
import { check, formOut, sendError, type FormRow } from '@/lib/lead-capture/server'

/**
 * GET /api/v1/lead-forms?active=true → { forms }
 * Scope: contacts:read · plan: allow_lead_forms
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const { db, userId } = ctx
  try {
    let q = db.from('lead_forms').select('*').eq('user_id', userId)
    if (req.query.active === 'true') q = q.eq('is_active', true)
    else if (req.query.active === 'false') q = q.eq('is_active', false)
    const rows = (check(await q.order('created_at', { ascending: false }).limit(200)) || []) as FormRow[]
    return res.status(200).json({ forms: rows.map(formOut) })
  } catch (e) {
    return sendError(res, e)
  }
}
