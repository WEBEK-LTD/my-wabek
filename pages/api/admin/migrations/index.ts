import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { STATUSES, checklistProgress, normalizeChecklist, parseSettings } from '@/lib/migration/service'
import { dbError, loadSettings, saveSettings } from '@/lib/migration/server'

// GET /api/admin/migrations?status=&q=  → projects + counts + service settings
// PUT /api/admin/migrations { enabled, free_for_annual, price, currency } → service settings
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'PUT') {
      const s = parseSettings(req.body || {})
      await saveSettings(db, s)
      await logAction({ userId: admin.userId, action: 'admin_migration_settings', resource: 'migration', details: s as unknown as Record<string, unknown> })
      return res.status(200).json({ settings: s })
    }
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
    let q = db.from('migration_projects').select('*, owner:user_id(email, name)').order('created_at', { ascending: false }).limit(300)
    const status = String(req.query.status || '')
    if ((STATUSES as readonly string[]).includes(status)) q = q.eq('status', status)
    const search = String(req.query.q || '').trim().slice(0, 100).replace(/[%,()]/g, '')
    if (search) q = q.or(`contact_email.ilike.%${search}%,contact_name.ilike.%${search}%,company.ilike.%${search}%`)
    const [{ data, error }, settings, { data: all }] = await Promise.all([q, loadSettings(db), db.from('migration_projects').select('status').limit(5000)])
    if (error) throw error
    const counts: Record<string, number> = {}
    for (const r of all || []) counts[r.status] = (counts[r.status] || 0) + 1
    return res.status(200).json({
      settings, counts,
      items: (data || []).map(p => ({ ...p, checklist: normalizeChecklist(p.checklist), progress: checklistProgress(p.checklist) })),
    })
  } catch (e) {
    return dbError(res, e, 'admin.list')
  }
}
