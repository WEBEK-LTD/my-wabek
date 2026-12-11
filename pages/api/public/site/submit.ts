import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { PUBLIC_ID_RE, RL, extractUtm } from '@/lib/lead-capture/core'
import { bodyOf, limit, loadPublicForm, publicCors, sendError, submitLead, visitorHash } from '@/lib/lead-capture/server'
import { accountForUser, domainOk, pageUrlOf } from '@/lib/lead-capture/public'

export const config = { api: { bodyParser: { sizeLimit: '32kb' } } }

const schema = z.object({
  form: z.string().regex(PUBLIC_ID_RE),
  values: z.record(z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])).refine(v => Object.keys(v).length <= 40),
  consent: z.boolean().optional(),
  url: z.string().max(2000).optional(),
  ref: z.string().max(2000).optional(),
  // Honeypot: a hidden input real visitors never fill.
  website: z.string().max(500).optional(),
  // Milliseconds the form was on screen before it was sent (bots post instantly).
  elapsed: z.number().optional(),
})

/**
 * POST /api/public/site/submit { form, values, consent?, url?, ref?, website?, elapsed? }
 *   → { ok: true, message, redirect_url } | 400 { code: 'invalid_fields', fields: { key: error } }
 * Open CORS (text/plain or JSON). Per-IP and per-form rate limits; the IP is
 * stored only as a salted daily hash.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (publicCors(req, res, 'POST')) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const p = schema.safeParse(bodyOf(req))
  if (!p.success) return res.status(400).json({ error: 'Invalid request', code: 'invalid' })
  const b = p.data
  const ip = visitorHash(req)
  if (!(await limit(res, RL.submitIp(ip)))) return
  try {
    const db = supabaseAdmin()
    const form = await loadPublicForm(db, b.form)
    if (!form) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
    const done = { ok: true, message: form.success_message || '', redirect_url: form.redirect_url || null }
    // Bots: same answer as a real submission, nothing stored.
    if ((b.website && b.website.trim()) || (typeof b.elapsed === 'number' && b.elapsed >= 0 && b.elapsed < 1500)) return res.status(200).json(done)
    if (!(await limit(res, RL.submitForm(form.id, ip)))) return
    if (!(await limit(res, RL.submitFormTotal(form.id)))) return
    const acc = await accountForUser(db, form.user_id)
    if (!acc || !acc.plan.features.allow_lead_forms) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
    const pageUrl = pageUrlOf(b.url)
    if (!domainOk(req, res, acc, pageUrl)) return
    const r = await submitLead(db, form, {
      values: b.values, consent: b.consent === true, pageUrl, referrer: pageUrlOf(b.ref), utm: extractUtm(pageUrl, b.ref), ipHash: ip, via: 'embed',
    })
    if (!r.ok) return res.status(400).json({ error: 'Please check the highlighted fields', code: 'invalid_fields', fields: r.errors })
    return res.status(200).json(done)
  } catch (e) {
    return sendError(res, e)
  }
}
