import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { requireAi, monthUsage, sendError, withDefaults, check } from '@/lib/ai-crm/server'
import { aiConfigured, sttProvider } from '@/lib/ai-crm/provider'

/**
 * GET /api/ai-crm/settings — plan access, account AI settings, this month's usage,
 *   which providers are configured (text / speech) — for the AI pages and the inbox.
 * PUT /api/ai-crm/settings — the account off switch and per-feature toggles.
 */
const schema = z.object({
  enabled: z.boolean(),
  summary_auto: z.boolean(),
  extract_mode: z.enum(['off', 'suggest', 'auto']),
  extract_threshold: z.coerce.number().min(0.5).max(1),
  extract_fields: z.array(z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/)).max(50),
  sentiment_enabled: z.boolean(),
  sentiment_routing: z.boolean(),
  transcription_enabled: z.boolean(),
  translation_enabled: z.boolean(),
  tone_enabled: z.boolean(),
  coaching_enabled: z.boolean(),
  coaching_daily_cap: z.coerce.number().int().min(0).max(5000),
}).partial()

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') { res.setHeader('Allow', 'GET, PUT'); return res.status(405).json({ error: 'Method not allowed' }) }
  // Reading is open to inbox / CRM members too (the inbox needs the toggles); writing needs AI edit.
  const ctx = await requireAi(req, res, req.method === 'GET' ? ['ai_agent', 'inbox', 'crm'] : 'ai_agent')
  if (!ctx) return
  try {
    if (req.method === 'PUT') {
      const parsed = schema.safeParse(req.body || {})
      if (!parsed.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid_fields', fields: parsed.error.errors.map(e => e.path.join('.')) })
      const next = withDefaults({ ...ctx.settings, ...parsed.data })
      check(await ctx.db.from('ai_crm_settings').upsert({ user_id: ctx.ownerId, ...next, updated_by: ctx.actorId, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))
      ctx.settings = next
    }
    const [usage, text, stt] = await Promise.all([monthUsage(ctx.db, ctx.ownerId, ctx.access), aiConfigured(), sttProvider()])
    const { data: fields } = await ctx.db.from('crm_field_definitions').select('key, label, type').eq('user_id', ctx.ownerId).order('position')
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({
      access: ctx.access, settings: ctx.settings, usage,
      configured: { text, speech: !!stt },
      fields: ((fields || []) as { key: string; label: string; type: string }[]).filter(f => f.type !== 'file'),
    })
  } catch (e) {
    return sendError(res, e)
  }
}
