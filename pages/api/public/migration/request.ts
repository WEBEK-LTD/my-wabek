import { createHash } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, hitRateLimit } from '@/lib/middleware'
import { defaultChecklist, validateRequest, priceForSize } from '@/lib/migration/service'
import { addEvent, dbError, loadSettings } from '@/lib/migration/server'
import { notifyAdminsMigrationRequest } from '@/lib/migration/admin-notify'

// POST /api/public/migration/request — the public /migrate page (no account yet).
// The lead lands in the admin migration board (user_id null); the team links it
// to the account once the visitor signs up. 5 requests / hour / IP; honeypot `website`.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ip = getClientIp(req)
  const ipHash = createHash('sha256').update(`migration:${ip}`).digest('hex').slice(0, 32)
  if (!(await hitRateLimit(`migration-lead:${ipHash}`, 5, 3600))) return res.status(429).json({ error: 'Too many requests, try again later', code: 'rate_limited' })
  if (typeof req.body?.website === 'string' && req.body.website.trim()) return res.status(200).json({ ok: true }) // bot
  const v = validateRequest(req.body || {})
  if (!v.ok) return res.status(400).json({ error: 'Check the highlighted fields', code: 'invalid_fields', fields: v.fields })
  const db = supabaseAdmin()
  try {
    const settings = await loadSettings(db)
    if (!settings.enabled) return res.status(403).json({ error: 'The migration service is paused', code: 'service_paused' })
    const lang = ['en', 'ar', 'fr', 'tr'].includes(String(req.body?.language)) ? String(req.body.language) : null
    // Billing is decided by the team once the account is known (annual plans are free).
    const { data, error } = await db.from('migration_projects').insert({
      ...v.value, user_id: null, origin: 'public', language: lang,
      ...(() => { const p = priceForSize(settings, v.value.data_size); return p === null ? { billing: 'quote', price: 0 } : { billing: 'paid', price: p } })(),
      currency: settings.currency,
      checklist: defaultChecklist(), ip_hash: ipHash,
    }).select('id, billing, price, currency').single()
    if (error) throw error
    await addEvent(db, { project_id: data.id, user_id: null, kind: 'status', status: 'requested', actor: 'customer' })
    await notifyAdminsMigrationRequest({ ...v.value, id: data.id, origin: 'public', billing: data.billing, price: Number(data.price) || 0, currency: data.currency })
    return res.status(201).json({ ok: true })
  } catch (e) {
    return dbError(res, e, 'public.request')
  }
}
