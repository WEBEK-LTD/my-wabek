import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth } from '@/lib/portal/v1'
import { phoneDigits, validPhone } from '@/lib/portal/core'
import { check, revokeCustomerSessions, sendError } from '@/lib/portal/server'
import { apiRecordAccess, applyContactAccess, innerContact, OUT_OF_SCOPE, recipientOutOfScope } from '@/lib/governance/scope'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET    /api/v1/portal/sessions[?phone=…]          signed-in customers (newest activity first)
 * DELETE /api/v1/portal/sessions?phone=… | ?contact_id=…   sign one customer out of the portal everywhere
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'DELETE', 'OPTIONS'].includes(String(req.method))) { res.setHeader('Allow', 'GET, DELETE'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  const phone = req.query.phone ? phoneDigits(req.query.phone) : null
  const contactId = String(req.query.contact_id || '')
  if (phone !== null && !validPhone(phone)) return res.status(400).json({ error: 'Invalid phone', code: 'invalid_phone' })
  try {
    const access = await apiRecordAccess(ctx.auth)
    if (req.method === 'GET') {
      let q = applyContactAccess(ctx.db.from('portal_sessions').select(innerContact('id, contact_id, phone, created_at, last_seen_at, expires_at', access))
        .eq('user_id', ctx.userId).is('revoked_at', null).gt('expires_at', new Date().toISOString()), access)
      if (phone) q = q.eq('phone', phone)
      const rows = check(await q.order('last_seen_at', { ascending: false }).limit(200))
      return res.status(200).json({ sessions: rows || [] })
    }
    if (!phone && !UUID_RE.test(contactId)) return res.status(400).json({ error: 'phone or contact_id required', code: 'invalid' })
    if (await recipientOutOfScope(access, phone ? { phone } : { contactId })) return res.status(404).json(OUT_OF_SCOPE)
    const revoked = await revokeCustomerSessions(ctx.db, ctx.userId, phone ? { phone } : { contactId })
    return res.status(200).json({ revoked })
  } catch (e) {
    return sendError(res, e)
  }
}
