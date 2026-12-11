import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { BRAND_APP_STATUSES } from '@/lib/brand-apps/status'
import { buildConfigured, dbError } from '@/lib/brand-apps/server'

// GET /api/admin/brand-apps?status= — branded app requests (newest activity first).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  try {
    let q = db.from('brand_app_requests')
      .select('id, user_id, brand_key, app_name, status, store_option, primary_color, ios_bundle_id, android_package, submitted_at, updated_at, last_build_at, build_count, owner:user_id(email, name)')
      .order('updated_at', { ascending: false }).limit(200)
    const status = String(req.query.status || '')
    if ((BRAND_APP_STATUSES as readonly string[]).includes(status)) q = q.eq('status', status)
    else q = q.neq('status', 'draft')
    const { data, error } = await q
    if (error) throw error
    const { data: all } = await db.from('brand_app_requests').select('status').neq('status', 'draft').limit(2000)
    const counts: Record<string, number> = {}
    for (const r of all || []) counts[r.status] = (counts[r.status] || 0) + 1
    return res.status(200).json({ items: data || [], counts, build: buildConfigured() })
  } catch (e) {
    return dbError(res, e, 'admin.list')
  }
}
