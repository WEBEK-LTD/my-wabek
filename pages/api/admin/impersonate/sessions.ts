import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { isMissingDbObject } from '@/lib/db-compat'
import { listImpersonationSessions } from '@/lib/impersonation/server'
import { isUuid } from '@/lib/impersonation/policy'

/**
 * GET /api/admin/impersonate/sessions?page&limit&admin_id&account_id&q
 *   → { sessions: [{ admin_email, account_email, reason, started_at, ended_at, status, … }], total, page, limit }
 * Admin → Logs → Support sessions.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || ''
  const page = Math.max(1, parseInt(one(req.query.page), 10) || 1)
  const limit = Math.min(100, Math.max(1, parseInt(one(req.query.limit), 10) || 25))
  const q = one(req.query.q).replace(/[%_,()*\\]/g, ' ').trim().slice(0, 80)
  try {
    const r = await listImpersonationSessions({
      page, limit, q: q || undefined,
      adminId: isUuid(one(req.query.admin_id)) ? one(req.query.admin_id) : undefined,
      accountId: isUuid(one(req.query.account_id)) ? one(req.query.account_id) : undefined,
    })
    return res.status(200).json({ ...r, page, limit })
  } catch (e) {
    if (isMissingDbObject(e as { message?: string; code?: string })) return res.status(200).json({ sessions: [], total: 0, page, limit, not_migrated: true })
    console.error('[impersonate] list failed:', (e as Error)?.message || e)
    return res.status(500).json({ error: 'Failed to load support sessions' })
  }
}
