import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { v1Auth, v1Form } from '@/lib/lead-capture/api-v1'
import { UTM_KEYS, extractUtm, type Utm } from '@/lib/lead-capture/core'
import { check, sendError, submissionOut, submitLead } from '@/lib/lead-capture/server'
import { pageUrlOf } from '@/lib/lead-capture/public'

const postSchema = z.object({
  values: z.record(z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])).refine(v => Object.keys(v).length <= 40),
  consent: z.boolean().optional(),
  page_url: z.string().max(2000).optional(),
  referrer: z.string().max(2000).optional(),
  utm: z.record(z.string().max(100)).optional(),
})

/**
 * GET  /api/v1/lead-forms/:id/submissions?before=<ISO>&limit=50 → { submissions, next_before }   (contacts:read)
 * POST /api/v1/lead-forms/:id/submissions { values, consent?, page_url?, referrer?, utm? }
 *   → 201 { submission: { id, contact_id, deal_id, welcome_status } }                          (contacts:write)
 * Same processing as the website form (contact, custom fields, note, deal,
 * welcome message only with consent). The form must be active.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  const { db, userId } = ctx
  try {
    const form = await v1Form(db, userId, req.query.id)
    if (!form) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
    if (req.method === 'GET') {
      const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50))
      const before = Date.parse(String(req.query.before || ''))
      let q = db.from('lead_form_submissions').select('*').eq('form_id', form.id).eq('user_id', userId)
      if (Number.isFinite(before)) q = q.lt('created_at', new Date(before).toISOString())
      const rows = (check(await q.order('created_at', { ascending: false }).limit(limit)) || []) as Record<string, unknown>[]
      return res.status(200).json({ submissions: rows.map(submissionOut), next_before: rows.length === limit ? rows[rows.length - 1].created_at : null })
    }
    if (req.method === 'POST') {
      if (!form.is_active) return res.status(409).json({ error: 'This form is paused', code: 'form_inactive' })
      const p = postSchema.safeParse(req.body || {})
      if (!p.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid', details: p.error.errors.slice(0, 5) })
      const b = p.data
      const pageUrl = pageUrlOf(b.page_url)
      const utm: Utm = extractUtm(pageUrl, b.referrer)
      for (const k of UTM_KEYS) if (b.utm?.[k]) utm[k] = b.utm[k].trim().slice(0, 100)
      const r = await submitLead(db, form, { values: b.values, consent: b.consent === true, pageUrl, referrer: pageUrlOf(b.referrer), utm, ipHash: null, via: 'api' })
      if (!r.ok) return res.status(400).json({ error: 'Invalid field values', code: 'invalid_fields', fields: r.errors })
      return res.status(201).json({ submission: { id: r.submissionId, contact_id: r.contactId, deal_id: r.dealId, welcome_status: r.welcome } })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
