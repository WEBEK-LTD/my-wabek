// Cloud API number health: a number whose access token Meta no longer
// accepts (expired / revoked / password changed) is marked disconnected, with
// a notification, instead of staying "connected" while every send fails.
// Server-side only.
import { supabaseAdmin } from './supabase'
import { getPhoneNumberInfo } from './whatsapp'
import { notifyInstanceDisconnected } from './notifications'

type MetaErr = { response?: { status?: number; data?: { error?: { code?: number; type?: string } } } }

/**
 * Meta's "the access token is not valid" errors: OAuthException code 190
 * (expired / invalidated session), HTTP 401, and code 102 (session invalid).
 * Permission errors (#10, #200) and rate limits are NOT auth failures.
 */
export function isMetaAuthError(err: unknown): boolean {
  const e = (err || {}) as MetaErr
  const code = e.response?.data?.error?.code
  if (code === 190 || code === 102) return true
  return e.response?.status === 401
}

// One status change + notification per number per 10 minutes, even when a
// whole batch of sends fails at once.
const recent = new Map<string, number>()

export async function markCloudInstanceAuthFailed(instanceId: string, userId: string, reason?: string | null): Promise<void> {
  if (!instanceId) return
  const now = Date.now()
  if ((recent.get(instanceId) || 0) > now - 10 * 60 * 1000) return
  recent.set(instanceId, now)
  if (recent.size > 2000) recent.clear()
  try {
    const db = supabaseAdmin()
    const { data: updated } = await db.from('whatsapp_instances')
      .update({ status: 'disconnected', updated_at: new Date().toISOString() })
      .eq('id', instanceId).eq('status', 'connected')
      .select('id, user_id, phone_number, display_name')
    const row = updated?.[0]
    if (!row) return // already disconnected (or not ours to change)
    console.warn(`[instance-health] Cloud number ${instanceId} marked disconnected: Meta rejected the access token${reason ? ` (${reason})` : ''}`)
    await notifyInstanceDisconnected(row.user_id || userId, String(row.phone_number || row.display_name || ''), row.id)
  } catch (e) {
    console.error('[instance-health] could not mark instance disconnected:', (e as Error)?.message)
  }
}

/**
 * Periodic check (cron, every 30 min): one cheap Graph call per connected
 * Cloud API number (GET /{phone_number_id}?fields=display_phone_number,…).
 * Only auth failures change the status; network errors / rate limits do not.
 */
export async function checkCloudInstancesHealth(limit = 200): Promise<{ checked: number; disconnected: number }> {
  const db = supabaseAdmin()
  const { data: rows } = await db.from('whatsapp_instances')
    .select('id, user_id, phone_number_id, access_token, instance_type, type, status')
    .eq('status', 'connected')
    .not('phone_number_id', 'is', null)
    .order('updated_at', { ascending: true })
    .limit(limit)
  const cloud = (rows || []).filter(r => {
    const t = String(r.instance_type || r.type || 'cloud_api')
    return t !== 'wa_web' && t !== 'baileys' && r.access_token && r.phone_number_id
  })
  let disconnected = 0
  // Small concurrency: this runs inside a cron request.
  for (let i = 0; i < cloud.length; i += 10) {
    await Promise.all(cloud.slice(i, i + 10).map(async r => {
      try {
        await getPhoneNumberInfo(String(r.phone_number_id), String(r.access_token))
      } catch (e) {
        if (isMetaAuthError(e)) {
          recent.delete(r.id)
          await markCloudInstanceAuthFailed(r.id, r.user_id, (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message)
          disconnected++
        }
      }
    }))
  }
  return { checked: cloud.length, disconnected }
}
