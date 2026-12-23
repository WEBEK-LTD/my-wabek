import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'
import { TEMPLATES, WINDOW_DEFAULT_SETTING } from '@/lib/wa-smart-send'
import { otpTemplateName } from '@/lib/otp-template'

const DEFAULT_CONFIG: Record<string, string> = { ...TEMPLATES }
const WINDOW_KEYS = new Set(Object.values(WINDOW_DEFAULT_SETTING).filter((v): v is string => !!v))
const TEMPLATE_NAME_RE = /^[a-z0-9_]{1,512}$/

/**
 * Only real overrides: a value equal to the built-in name is not one (older
 * versions of the page saved every default as if it were an override).
 */
function cleanOverrides(raw: unknown): Record<string, string> {
  let v = raw
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { v = null } }
  const out: Record<string, string> = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val !== 'string' || !val.trim()) continue
    if (!(k in DEFAULT_CONFIG) && !WINDOW_KEYS.has(k)) continue
    if (DEFAULT_CONFIG[k] === val.trim()) continue
    out[k] = val.trim()
  }
  return out
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await db.from('system_settings').select('value').eq('key', 'wa_templates').maybeSingle()
    if (error) {
      console.error('[admin/wa-templates] load failed:', error.message)
      return res.status(500).json({ error: 'Failed to load templates' })
    }
    const overrides = cleanOverrides(data?.value)
    // `templates` is kept as an alias of `overrides` for older clients.
    return res.status(200).json({ overrides, templates: overrides, defaults: DEFAULT_CONFIG, otp_template_name: await otpTemplateName() })
  }

  if (req.method === 'POST') {
    const input = req.body?.templates ?? req.body?.overrides
    if (!input || typeof input !== 'object' || Array.isArray(input)) return res.status(400).json({ error: 'templates must be an object' })
    for (const [k, val] of Object.entries(input as Record<string, unknown>)) {
      if (!(k in DEFAULT_CONFIG) && !WINDOW_KEYS.has(k)) return res.status(400).json({ error: `Unknown template key: ${k}` })
      if (val !== null && val !== undefined && typeof val !== 'string') return res.status(400).json({ error: `Invalid value for ${k}` })
      if (typeof val === 'string' && val.trim() && !TEMPLATE_NAME_RE.test(val.trim())) {
        return res.status(400).json({ error: `Invalid template name for ${k} (lowercase letters, digits and _ only)` })
      }
    }
    const overrides = cleanOverrides(input)
    const { error } = await db.from('system_settings')
      .upsert({ key: 'wa_templates', value: overrides, updated_at: new Date().toISOString() }, { onConflict: 'key' })
    if (error) {
      console.error('[admin/wa-templates] save failed:', error.message)
      return res.status(500).json({ error: 'Failed to save templates' })
    }
    await logAction({
      userId: admin.userId, action: 'admin_update_wa_templates', resource: 'system_settings', resourceId: 'wa_templates',
      details: { overrides }, ipAddress: getClientIp(req),
    })
    return res.status(200).json({ success: true, overrides })
  }

  return res.status(405).end()
}
