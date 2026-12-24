import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireWixCaller } from '@/lib/wix-auth'
import { WIX_EVENTS, isUntouchedDefault, pickWixLanguage } from '@/lib/wix-events'
import { settingObject } from '@/lib/settings'

const MAX_TEMPLATE_LENGTH = 2000
const KEY_RE = /^[a-z_]{1,40}$/

// Wix notification texts for the Wix app page (/wix-setup) and the dashboard.
// ONE store per account: system_settings `wix_templates_<userId>` (the same
// one /api/settings/wix-templates and the order webhook use). The older
// per-store `wix_templates_<instanceId>` texts are still read (the webhook
// uses them below the account's texts) but never written again.
//
//   GET  → { templates: { event: text } (saved custom texts only),
//            defaults: { event: default text in the merchant's language } }
//   POST { templates: { event: text } } → merges ONLY the sent events; an
//        empty string (or a text equal to a default) resets that event to its
//        default. Other events keep their saved text.
// Dashboard team members need Integrations view (GET) / edit (POST).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const caller = await requireWixCaller(req, res, 'integrations')
  if (!caller) return
  const db = supabaseAdmin()

  // Which Wix store: the verified instance, or (dashboard users) a store
  // linked to them — only needed to read the legacy per-store texts.
  let instanceId = caller.wixInstanceId || ''
  if (!instanceId) {
    const requested = (req.query.instance_id || req.body?.instance_id) as string
    if (requested && typeof requested === 'string') {
      const { data: link } = await db.from('wix_user_links').select('wix_instance_id')
        .eq('user_id', caller.userId).eq('wix_instance_id', requested).maybeSingle()
      if (!link) return res.status(404).json({ error: 'Wix store not linked to your account' })
      instanceId = requested
    }
  }

  const userKey = `wix_templates_${caller.userId}`
  const legacyKey = instanceId ? `wix_templates_${instanceId}` : null

  const loadUserTemplates = async () => {
    const { data, error } = await db.from('system_settings').select('value').eq('key', userKey).maybeSingle()
    if (error) throw new Error(error.message)
    return { ...settingObject(data?.value) } as Record<string, string>
  }

  if (req.method === 'GET') {
    const keys = legacyKey ? [userKey, legacyKey] : [userKey]
    const { data, error } = await db.from('system_settings').select('key, value').in('key', keys)
    if (error) {
      console.error('[wix templates] load failed:', error.message)
      return res.status(500).json({ error: 'Could not load templates' })
    }
    const byKey = new Map((data || []).map(r => [r.key as string, settingObject(r.value)]))
    const { data: u } = await db.from('users').select('language').eq('id', caller.userId).maybeSingle()
    const lang = pickWixLanguage(u?.language)
    // Same precedence as the webhook: account texts over legacy per-store ones;
    // a stored copy of a default is not a custom text.
    const templates: Record<string, string> = {}
    for (const src of [legacyKey ? byKey.get(legacyKey) : null, byKey.get(userKey)]) {
      for (const [k, v] of Object.entries(src || {})) {
        if (typeof v === 'string' && v.trim() && !isUntouchedDefault(k, v)) templates[k] = v
      }
    }
    const defaults = Object.fromEntries(WIX_EVENTS.map(e => [e.key, e.defaults[lang]]))
    return res.status(200).json({ templates, defaults, language: lang })
  }

  // POST: only a flat { event_key: "message text" } map, merged into the account store
  const input = req.body?.templates
  if (!input || typeof input !== 'object' || Array.isArray(input)) return res.status(400).json({ error: 'templates must be an object' })
  let saved: Record<string, string>
  try {
    saved = await loadUserTemplates()
  } catch (e) {
    console.error('[wix templates] load failed:', (e as Error).message)
    return res.status(500).json({ error: 'Could not save templates' })
  }
  for (const [k, v] of Object.entries(input).slice(0, 60)) {
    if (!KEY_RE.test(k) || typeof v !== 'string') continue
    if (!v.trim() || isUntouchedDefault(k, v)) delete saved[k]
    else saved[k] = v.slice(0, MAX_TEMPLATE_LENGTH)
  }
  const { error } = await db.from('system_settings').upsert({ key: userKey, value: saved, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) {
    console.error('[wix templates] save failed:', error.message)
    return res.status(500).json({ error: 'Could not save templates' })
  }
  // A legacy per-store text for an event the merchant just reset would win
  // back as soon as the account text is gone: drop those events there too.
  if (legacyKey) {
    const reset = Object.entries(input).filter(([k, v]) => KEY_RE.test(k) && typeof v === 'string' && (!v.trim() || isUntouchedDefault(k, v))).map(([k]) => k)
    if (reset.length) {
      const { data: legacy } = await db.from('system_settings').select('value').eq('key', legacyKey).maybeSingle()
      const lv = { ...settingObject(legacy?.value) }
      if (reset.some(k => k in lv)) {
        for (const k of reset) delete lv[k]
        await db.from('system_settings').update({ value: lv, updated_at: new Date().toISOString() }).eq('key', legacyKey)
      }
    }
  }
  return res.status(200).json({ success: true, templates: saved })
}
