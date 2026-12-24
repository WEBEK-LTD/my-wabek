// PATCH /api/admin/affiliates/<id> { status?, rate_override_pct?, admin_note? }
// Approve / reject / suspend / reactivate an affiliate, set a personal rate.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'
import { allowMethods, dbFail, fail } from '@/lib/platform-growth/http'

const STATUSES = ['pending', 'approved', 'rejected', 'suspended']

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['PATCH'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail(res, 400, 'invalid_id', 'Invalid id')
  const db = supabaseAdmin()
  const b = (req.body || {}) as Record<string, unknown>
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if ('status' in b) {
    if (!STATUSES.includes(String(b.status))) return fail(res, 400, 'invalid_status', 'Invalid status')
    update.status = b.status
    if (b.status === 'approved') {
      // The approval date is the day of the approval, not of the last "Save".
      const { data: cur, error: curErr } = await db.from('affiliate_profiles').select('status').eq('id', id).maybeSingle()
      if (curErr) return dbFail(res, 'admin affiliate lookup', curErr)
      if (cur?.status !== 'approved') update.approved_at = new Date().toISOString()
    }
  }
  if ('rate_override_pct' in b) {
    if (b.rate_override_pct === null || b.rate_override_pct === '') update.rate_override_pct = null
    else {
      const n = Number(b.rate_override_pct)
      if (!Number.isFinite(n) || n < 0 || n > 90) return fail(res, 400, 'invalid_rate', 'Rate must be between 0 and 90')
      update.rate_override_pct = Math.round(n * 100) / 100
    }
  }
  if ('admin_note' in b) update.admin_note = typeof b.admin_note === 'string' && b.admin_note.trim() ? b.admin_note.trim().slice(0, 1000) : null
  const { data, error } = await db.from('affiliate_profiles').update(update).eq('id', id).select('id, status, rate_override_pct, admin_note').maybeSingle()
  if (error) return dbFail(res, 'admin affiliate update', error)
  if (!data) return fail(res, 404, 'not_found', 'Affiliate not found')
  await logAction({ userId: admin.userId, action: 'admin_affiliate_update', resource: 'affiliate_profile', resourceId: id, details: update, ipAddress: getClientIp(req) })
  return res.status(200).json({ affiliate: data })
}
