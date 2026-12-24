import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'
import { clearSettingsCache, isRedactedPlaceholder, maskSecret } from '@/lib/settings'
import { AI_KEY_SETTING, getAIClient, getAIConfig, savedKeyFor } from '@/lib/ai-client'
import { platformKey } from '@/lib/platform-keys'

/** A stored value as text: the seed saved "true" / "500" as JSON text once, this page saves them twice. */
function jsonVal(v: unknown): string {
  if (v === null || v === undefined) return ''
  try { return String(JSON.parse(String(v))) } catch { return String(v) }
}

const between = (min: number, max: number) => (v: string) => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max
/** Keys this page can save, and the values each accepts (same limits as the fields in pages/admin/ai-settings.tsx). */
const AI_KEYS: Record<string, (value: string) => boolean> = {
  ai_provider: v => ['deepseek', 'openai'].includes(v),
  ai_deepseek_api_key: v => v.length <= 500,
  ai_openai_api_key: v => v.length <= 500,
  ai_reviews_enabled: v => ['true', 'false'].includes(v),
  ai_review_interval_hours: between(1, 168),
  ai_inactivity_hours: between(1, 168),
  ai_max_messages: between(2, 200),
  ai_daily_limit: between(1, 100_000),
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireAdmin(req, res)
  if (!user) return
  const db = supabaseAdmin()
  clearSettingsCache() // this page shows and tests what is saved now

  if (req.method === 'GET') {
    const { data, error } = await db.from('system_settings')
      .select('key, value').in('key', [...Object.keys(AI_KEYS), ...getUsageKeys()])

    if (error) {
      console.error('[ai-settings] load failed:', error.message)
      return res.status(500).json({ error: 'Failed to load settings' })
    }
    const settings: Record<string, string> = {}
    for (const row of data || []) settings[row.key] = jsonVal(row.value)

    // Never return the raw API key — only a mask.
    const saved = { current: settings.ai_provider || 'deepseek', deepseek: settings.ai_deepseek_api_key || '', openai: settings.ai_openai_api_key || '' }
    for (const [provider, field] of Object.entries(AI_KEY_SETTING)) {
      const value = savedKeyFor(provider, saved)
      delete settings[field]
      if (!value) continue
      settings[`${field}_masked`] = maskSecret(value)
      settings[`has_${field}`] = 'true'
    }
    // Without a key here the AI features use the platform key (/admin/platform-keys).
    const active = await getAIConfig()
    settings['key_source'] = active?.source || ''
    settings['key_provider'] = active?.provider || ''

    // Monthly usage
    const monthlyUsage = getUsageKeys().reduce((sum, key) => sum + parseInt(settings[key] || '0'), 0)
    settings['ai_monthly_usage'] = String(monthlyUsage)

    return res.status(200).json({ settings })
  }

  if (req.method === 'PUT') {
    const updates = Object.entries((req.body || {}) as Record<string, unknown>)
      .filter(([key]) => Object.hasOwn(AI_KEYS, key))
      .map(([key, value]) => [key, String(value ?? '').trim()])
      // Empty or masked API key means "keep the current key".
      .filter(([key, value]) => !Object.values(AI_KEY_SETTING).includes(key) || (value && !isRedactedPlaceholder(value) && !value.includes('••')))
    if (updates.some(([key, value]) => !AI_KEYS[key](value))) return res.status(400).json({ error: 'Invalid data' })

    const has = (key: string) => updates.some(([k]) => k === key)
    if (has('ai_provider') || Object.values(AI_KEY_SETTING).some(has)) {
      const { data, error } = await db.from('system_settings').select('key, value').in('key', ['ai_provider', ...Object.values(AI_KEY_SETTING)])
      if (error) return res.status(500).json({ error: 'Failed to save settings' })
      const now = Object.fromEntries((data || []).map(r => [r.key, jsonVal(r.value)])) as Record<string, string>
      const saved = { current: now.ai_provider || 'deepseek', deepseek: now.ai_deepseek_api_key || '', openai: now.ai_openai_api_key || '' }
      const chosen = updates.find(([key]) => key === 'ai_provider')?.[1]
      const own = !chosen || has(AI_KEY_SETTING[chosen]) || !!savedKeyFor(chosen, saved)
      // Without its key the new provider would refuse every request of every customer.
      if (!own && !(chosen === 'deepseek' && (await platformKey('DEEPSEEK_API_KEY')))) {
        return res.status(400).json({ error: 'Add an API key for this provider first', code: 'provider_key_missing' })
      }
      // The one old field holds the OpenAI key: give it its own field before anything else is saved.
      if (saved.current === 'openai' && !saved.openai && saved.deepseek) {
        if (!has('ai_openai_api_key')) updates.unshift(['ai_openai_api_key', saved.deepseek])
        if (!has('ai_deepseek_api_key')) updates.push(['ai_deepseek_api_key', ''])
      }
    }
    for (const [key, value] of updates) {
      // Store as JSON string since value column is JSONB
      const { error } = await db.from('system_settings').upsert({ key, value: JSON.stringify(value) }, { onConflict: 'key' })
      if (error) {
        console.error(`[ai-settings] saving ${key} failed:`, error.message)
        return res.status(500).json({ error: 'Failed to save settings' })
      }
    }
    clearSettingsCache()
    if (updates.length) {
      await logAction({ userId: user.userId, action: 'admin_ai_settings_update', resource: 'system_settings', details: { keys: updates.map(([key]) => key) }, ipAddress: getClientIp(req) })
    }
    return res.status(200).json({ success: true })
  }

  // POST: test connection, with the key, model and request the AI features use
  if (req.method === 'POST') {
    if (!(await getAIConfig())) return res.status(400).json({ error: 'No API key configured' })
    try {
      const { client, model, provider } = await getAIClient({ maxRetries: 0 })
      const answer = await client.chat.completions.create({
        model, max_tokens: 10,
        messages: [{ role: 'user', content: 'Reply with just the word: connected' }],
      })
      const reply = answer.choices?.[0]?.message?.content?.trim()
      if (!reply) return res.status(400).json({ error: 'The AI provider returned an empty answer' })
      return res.status(200).json({ success: true, reply, provider, model })
    } catch (err: any) {
      console.error('[ai-settings] provider test failed:', err?.status || '', err?.message)
      if (err?.status) return res.status(400).json({ error: `API error: ${err.status}` })
      return res.status(500).json({ error: 'Could not reach the AI provider' })
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}

function getUsageKeys(): string[] {
  const keys = []
  const now = new Date()
  for (let i = 0; i < 30; i++) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000)
    keys.push(`ai_usage_${d.toISOString().split('T')[0]}`)
  }
  return keys
}
