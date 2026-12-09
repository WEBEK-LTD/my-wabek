import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'
import { SERVICE_STATUSES, parseServiceStatuses } from '@/lib/service-status'

const KEY = 'service_status'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = supabaseAdmin()

  // GET — public, no auth needed
  if (req.method === 'GET') {
    const { data, error } = await db
      .from('system_settings')
      .select('value')
      .eq('key', KEY)
      .maybeSingle()
    if (error) {
      console.error('[service-status] load failed:', error.message)
      return res.status(500).json({ error: 'Failed to load status' })
    }
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ services: parseServiceStatuses(data?.value) })
  }

  // POST — admin only
  if (req.method === 'POST') {
    const admin = await requireAdmin(req, res)
    if (!admin) return

    const { services } = req.body || {}
    if (!services || typeof services !== 'object' || Array.isArray(services)) return res.status(400).json({ error: 'services required' })
    const clean: Record<string, string> = {}
    for (const [k, v] of Object.entries(services as Record<string, unknown>)) {
      if (!/^[a-z0-9_-]{1,40}$/.test(k) || typeof v !== 'string' || !(SERVICE_STATUSES as readonly string[]).includes(v)) {
        return res.status(400).json({ error: `Invalid status for ${k.slice(0, 40)}` })
      }
      clean[k] = v
    }

    const { error } = await db.from('system_settings').upsert(
      { key: KEY, value: clean, updated_at: new Date().toISOString() },
      { onConflict: 'key' }
    )
    if (error) {
      console.error('[service-status] save failed:', error.message)
      return res.status(500).json({ error: 'Failed to save' })
    }
    await logAction({ userId: admin.userId, action: 'admin_update_service_status', resource: 'system_settings', resourceId: KEY, details: { services: clean }, ipAddress: getClientIp(req) })
    return res.status(200).json({ success: true })
  }

  return res.status(405).end()
}
