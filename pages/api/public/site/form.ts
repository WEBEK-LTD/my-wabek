import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { PUBLIC_ID_RE, RL } from '@/lib/lead-capture/core'
import { limit, loadPublicForm, publicCors, publicFormOut, sendError, visitorHash } from '@/lib/lead-capture/server'
import { accountForUser, domainOk, pageUrlOf } from '@/lib/lead-capture/public'

/**
 * GET /api/public/site/form?id=<form public id>&url=<page URL>
 * The fields and texts of an active form for the embed. Open CORS, cached briefly.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (publicCors(req, res, 'GET')) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await limit(res, RL.configIp(visitorHash(req))))) return
  const id = String(req.query.id || '')
  if (!PUBLIC_ID_RE.test(id)) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
  try {
    const db = supabaseAdmin()
    const form = await loadPublicForm(db, id)
    if (!form) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
    const acc = await accountForUser(db, form.user_id)
    if (!acc || !acc.plan.features.allow_lead_forms) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
    if (!domainOk(req, res, acc, pageUrlOf(req.query.url))) return
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60')
    res.setHeader('Vary', 'Origin')
    res.setHeader('Netlify-Vary', 'query') // the CDN ignores the query otherwise
    return res.status(200).json({ form: publicFormOut(form) })
  } catch (e) {
    return sendError(res, e)
  }
}
