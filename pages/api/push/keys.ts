import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { clearSettingsCache, settingObject } from '@/lib/settings'
import { getClientIp, logAction } from '@/lib/middleware'

/**
 * POST → makes a new key pair for browser notifications, saves it and turns
 * them on (admin). The private key never leaves the server. Browsers that
 * subscribed with the keys before subscribe again on their next visit.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  const { data, error } = await db.from('system_settings').select('value').eq('key', 'push_settings').maybeSingle()
  if (error) return res.status(500).json({ error: 'Could not save the keys', code: 'save_failed' })
  const before = settingObject(data?.value) as { vapid_subject?: unknown }
  const { publicKey, privateKey } = (await import('web-push')).default.generateVAPIDKeys()
  const value = {
    ...(typeof before.vapid_subject === 'string' ? { vapid_subject: before.vapid_subject } : {}),
    vapid_public: publicKey, vapid_private: privateKey, enabled: true,
  }
  const { error: saveErr } = await db.from('system_settings').upsert({ key: 'push_settings', value, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (saveErr) {
    console.error('[push] keys not saved:', saveErr.message)
    return res.status(500).json({ error: 'Could not save the keys', code: 'save_failed' })
  }
  clearSettingsCache()
  await logAction({ userId: admin.userId, action: 'admin_create_push_keys', resource: 'system_settings', resourceId: 'push_settings', ipAddress: getClientIp(req) })
  return res.status(200).json({ vapid_public: publicKey, enabled: true })
}
