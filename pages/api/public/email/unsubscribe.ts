import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { verifyToken } from '@/lib/email-marketing/core'
import { maskEmail, resubscribe, trackKey, unsubscribe, unsubscribeInfo } from '@/lib/email-marketing/server'
import { rateLimitAsync } from '@/lib/middleware'

const limiter = rateLimitAsync({ maxRequests: 60, windowMs: 60 * 1000 })

// Public unsubscribe page API (pages/email/unsubscribe.tsx).
//   GET  ?t= → { company, color, language, email (masked), suppressed }
//   POST { t, action: 'unsubscribe' | 'resubscribe' } → { ok, suppressed }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (!(await limiter(req, res))) return
  const raw = req.method === 'GET' ? req.query.t : (req.body || {}).t
  const t = verifyToken(raw, trackKey())
  if (!t) return res.status(404).json({ error: 'not_found' })
  try {
    if (req.method === 'GET') {
      const info = await unsubscribeInfo(t)
      if (!info) return res.status(404).json({ error: 'not_found' })
      const db = supabaseAdmin()
      const { data: s } = await db.from('email_mkt_settings').select('company_name, brand_color, default_language').eq('user_id', info.ownerId).maybeSingle()
      let language = s?.default_language || 'en'
      if (t.r) {
        const { data: r } = await db.from('email_mkt_recipients').select('campaign_id').eq('id', t.r).maybeSingle()
        if (r) {
          const { data: c } = await db.from('email_mkt_campaigns').select('language').eq('id', r.campaign_id).maybeSingle()
          if (c?.language) language = c.language
        }
      }
      return res.status(200).json({ company: s?.company_name || '', color: s?.brand_color || '#0B8A92', language, email: maskEmail(info.email), suppressed: info.suppressed })
    }
    if (req.method === 'POST') {
      const action = (req.body || {}).action
      if (action === 'unsubscribe') { const r = await unsubscribe(t); return r ? res.status(200).json({ ok: true, suppressed: true }) : res.status(404).json({ error: 'not_found' }) }
      if (action === 'resubscribe') { const ok = await resubscribe(t); return ok ? res.status(200).json({ ok: true, suppressed: false }) : res.status(404).json({ error: 'not_found' }) }
      return res.status(400).json({ error: 'invalid_action' })
    }
    return res.status(405).end()
  } catch (e) {
    console.error('[email-marketing] unsubscribe page:', (e as Error)?.message)
    return res.status(500).json({ error: 'error' })
  }
}
