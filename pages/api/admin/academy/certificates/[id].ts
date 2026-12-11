import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods, fail } from '@/lib/platform-growth/http'
import { academyFail } from '@/lib/platform-growth/academy/api'
import { adminRevokeCertificate } from '@/lib/platform-growth/academy/server'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// POST /api/admin/academy/certificates/<id> — { action: 'revoke', reason? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['POST'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const id = String(req.query.id || '')
  const body = (req.body || {}) as { action?: unknown; reason?: unknown }
  if (!UUID_RE.test(id)) return fail(res, 404, 'not_found', 'Certificate not found')
  if (body.action !== 'revoke') return fail(res, 400, 'invalid_action', 'Unknown action')
  try {
    const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
    if (!(await adminRevokeCertificate(id, reason))) return fail(res, 404, 'not_found', 'Certificate not found or already revoked')
    await logAction({ userId: admin.userId, action: 'academy_certificate_revoked', resource: 'academy_certificate', resourceId: id, details: { reason }, ipAddress: getClientIp(req) })
    return res.status(200).json({ ok: true })
  } catch (e) { return academyFail(res, 'admin revoke', e) }
}
