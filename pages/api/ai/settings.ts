import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanFeature } from '@/lib/middleware'
import { clampMaxTokens, clampTemperature, AI_DEFAULT_MAX_TOKENS, DEFAULT_ESCALATION_KEYWORDS, getAIConfig } from '@/lib/ai-engine'

const settingsSchema = z.object({
  instance_id: z.string().uuid(),
  is_enabled: z.boolean().optional(),
  system_prompt: z.string().max(8000).nullable().optional(),
  company_name: z.string().max(200).nullable().optional(),
  model: z.string().optional(), // ignored — the model is the one configured in Admin → AI settings
  max_tokens: z.coerce.number().optional(),
  temperature: z.coerce.number().optional(),
  escalation_keywords: z.string().max(1000).nullable().optional(),
  staff_wait_minutes: z.number().int().min(0).max(1440).optional(),
})

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'ai')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    try {
      const { data, error } = await db
        .from('ai_settings')
        .select('*')
        .eq('user_id', user.userId)
        .order('created_at')
      if (error) throw error
      // The provider/model actually used (Admin → AI settings, else env).
      const cfg = await getAIConfig().catch(() => null)
      return res.status(200).json({
        settings: data || [],
        engine: cfg ? { provider: cfg.provider, model: cfg.model } : null,
      })
    } catch (e) {
      // An empty list would read as "no instructions yet" and the next save would replace the real ones.
      console.error('[ai/settings] load failed:', (e as Error)?.message)
      return res.status(500).json({ error: 'Failed to load AI settings' })
    }
  }

  if (req.method === 'POST' || req.method === 'PUT') {
    const parsed = settingsSchema.safeParse(req.body || {})
    if (!parsed.success) return res.status(400).json({ error: 'Invalid data', details: parsed.error.errors })
    const {
      instance_id, is_enabled, system_prompt, company_name,
      max_tokens, temperature, escalation_keywords, staff_wait_minutes,
    } = parsed.data

    // Premium feature gate (Wix review requirement): AI Agents are a Pro+
    // feature. Free/Starter plans (or no plan assigned) cannot ENABLE the
    // AI assistant. (Disabling, or saving other settings while disabled,
    // is still allowed so users can configure ahead of upgrading.)
    if (is_enabled) {
      const allowed = await checkPlanFeature(user.userId, 'allow_ai')
      if (!allowed) {
        return res.status(403).json({
          error: 'Upgrade required',
          code: 'plan_feature',
          feature: 'allow_ai',
          detail: 'AI Agents are available on Pro and Business plans. Please upgrade to enable the AI assistant.',
          upgrade_required: true,
        })
      }
    }

    // Verify instance belongs to user
    const { data: inst } = await db.from('whatsapp_instances')
      .select('id').eq('id', instance_id).eq('user_id', user.userId).maybeSingle()
    if (!inst) return res.status(404).json({ error: 'Instance not found' })

    const cfg = await getAIConfig().catch(() => null)

    // No explicit `id`: on conflict the existing row keeps its primary key
    // (the column has a gen_random_uuid() default for inserts).
    const { data, error } = await db.from('ai_settings').upsert({
      user_id: user.userId,
      instance_id,
      is_enabled: is_enabled ?? false,
      system_prompt: system_prompt || null,
      company_name: company_name || null,
      // Informational: replies always use the admin-configured model.
      model: cfg?.model || 'deepseek-v4-flash',
      max_tokens: clampMaxTokens(max_tokens, AI_DEFAULT_MAX_TOKENS),
      temperature: clampTemperature(temperature),
      escalation_keywords: escalation_keywords ?? DEFAULT_ESCALATION_KEYWORDS, // '' = no words
      ...(staff_wait_minutes === undefined ? {} : { staff_wait_minutes }),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,instance_id' }).select().single()

    if (error) {
      console.error('[ai/settings] upsert error:', error.message)
      return res.status(500).json({ error: 'Failed to save AI settings' })
    }
    return res.status(200).json({ settings: data })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
