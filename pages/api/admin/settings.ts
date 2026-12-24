import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'
import { clearSettingsCache, isReservedSettingKey, redactSecrets, restoreRedacted } from '@/lib/settings'
import { settingProblem } from '@/lib/setting-limits'
import { SEO_OBJECT_KEYS, settingsObject } from '@/lib/seo/settings-repair'

const KEY_RE = /^[a-z0-9_]{1,64}$/

function parseValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw
  try { return JSON.parse(raw) } catch { return raw }
}

function sameJson(a: unknown, b: unknown): boolean {
  try { return JSON.stringify(a) === JSON.stringify(b) } catch { return false }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireAdmin(req, res)
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await db.from('system_settings').select('key, value')
      .not('key', 'like', 'magic_login_%')
      .not('key', 'like', 'meta_oauth_%')
      // One row per message to a Wix shopper: they would fill the 1,000 rows of an answer and hide settings.
      .not('key', 'like', 'wix_sent_%')
      .not('key', 'like', 'wix_booking_start_%')
      .order('key')
    // An empty form would be saved over what is stored.
    if (error) {
      console.error('[admin settings] load failed:', error.message)
      return res.status(500).json({ error: 'Failed to load settings' })
    }
    const settings: Record<string, unknown> = {}
    for (const row of data || []) {
      if (isReservedSettingKey(row.key)) continue
      settings[row.key] = redactSecrets(parseValue(row.value), row.key)
    }
    return res.status(200).json({ settings })
  }

  if (req.method === 'PUT') {
    const updates = req.body
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      return res.status(400).json({ error: 'Invalid body' })
    }

    const keys = Object.keys(updates).filter(k => KEY_RE.test(k) && !isReservedSettingKey(k))
    // Nothing is saved when one value is wrong.
    const wrong = keys.filter(k => settingProblem(k, (updates as Record<string, unknown>)[k]))
    if (wrong.length) return res.status(400).json({ error: 'Invalid data', code: 'setting_invalid', fields: wrong })

    const { data: existingRows, error: readErr } = keys.length
      ? await db.from('system_settings').select('key, value').in('key', keys)
      : { data: [] as { key: string; value: unknown }[], error: null }
    if (readErr) {
      console.error('[admin settings] load failed:', readErr.message)
      return res.status(500).json({ error: 'Failed to save settings' })
    }
    const existing = new Map((existingRows || []).map(r => [r.key, r.value]))

    const changed: string[] = []
    for (const key of keys) {
      const prevRaw = existing.get(key)
      const prev = parseValue(prevRaw)
      const value = restoreRedacted((updates as Record<string, unknown>)[key], prev)
      if (existing.has(key) && sameJson(value, prev)) continue // unchanged → don't rewrite

      // Keep the storage style already used for this key: raw JSON for keys
      // stored as objects/flags by dedicated endpoints, JSON-encoded string
      // otherwise (what getSetting() expects for legacy keys).
      // SEO objects are always stored as objects: a JSON string here was later spread
      // character by character into seo_settings by the SEO manager.
      const seoObject = (SEO_OBJECT_KEYS as readonly string[]).includes(key)
      const stored = seoObject ? settingsObject(value) : existing.has(key) && typeof prevRaw !== 'string' ? value : JSON.stringify(value)

      const row = { key, value: stored, updated_at: new Date().toISOString() }
      let { error } = await db.from('system_settings').upsert({ ...row, updated_by: user.userId }, { onConflict: 'key' })
      if (error && /updated_by/.test(error.message)) {
        // Older schema (009) has no updated_by column.
        ({ error } = await db.from('system_settings').upsert(row, { onConflict: 'key' }))
      }
      if (error) {
        console.error(`[admin settings] saving ${key} failed:`, error.message)
        return res.status(500).json({ error: 'Failed to save settings' })
      }
      changed.push(key)
    }
    clearSettingsCache()

    if (changed.length) {
      await logAction({ userId: user.userId, action: 'admin_settings_update', resource: 'system_settings', details: { keys: changed }, ipAddress: getClientIp(req) })
    }
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
