import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { hitRateLimit } from '@/lib/middleware'
import { monthStartInTz } from '@/lib/tz-dates'
import { nhAccess } from '@/lib/number-health/server/access'
import { ownerTz } from '@/lib/number-health/server/costs'
import { aiTemplate } from '@/lib/number-health/server/template-ai'
import { lintTemplate, approvalScore } from '@/lib/number-health/template-lint'

const schema = z.object({
  mode: z.enum(['write', 'improve']),
  // Not AUTHENTICATION: Meta writes those texts itself.
  category: z.enum(['MARKETING', 'UTILITY']),
  language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
  brief: z.string().max(1500).optional(),
  ui_lang: z.string().max(5).optional(),
  draft: z.object({
    name: z.string().max(512).optional(),
    header: z.string().max(200).nullable().optional(),
    body: z.string().max(2000).optional(),
    footer: z.string().max(200).nullable().optional(),
    buttons: z.array(z.object({ type: z.enum(['QUICK_REPLY', 'URL', 'PHONE_NUMBER']), text: z.string().max(60), url: z.string().max(2000).optional() })).max(10).optional(),
    samples: z.record(z.string().max(200)).optional(),
  }).optional(),
})

// POST /api/template-assistant/generate — AI writes or improves a template,
// then the linter predicts Meta's rejection reasons. Pro+, monthly quota.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'send_quality')
  if (!user) return
  let access
  try { access = await nhAccess(user.userId) } catch { return res.status(500).json({ error: 'Failed to load plan' }) }
  if (!access.features.allow_template_assistant) return res.status(403).json({ error: 'Upgrade required', code: 'plan_feature', feature: 'allow_template_assistant', upgrade_required: true })
  const parsed = schema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request', code: 'invalid', details: parsed.error.errors })
  const b = parsed.data
  if (b.mode === 'write' && !(b.brief || '').trim()) return res.status(400).json({ error: 'Describe the message first', code: 'brief_required' })
  if (b.mode === 'improve' && !(b.draft?.body || '').trim()) return res.status(400).json({ error: 'The template body is empty', code: 'body_required' })

  const db = supabaseAdmin()
  const limit = access.limits.template_assists_month
  if (limit >= 0) {
    const since = monthStartInTz(new Date(), await ownerTz(db, user.userId)).toISOString()
    const { count } = await db.from('template_assist_runs').select('id', { count: 'exact', head: true }).eq('user_id', user.userId).in('action', ['write', 'improve']).gte('created_at', since)
    if ((count || 0) >= limit) return res.status(429).json({ error: 'Monthly AI template limit reached', code: 'quota', limit, upgrade_required: true })
  }
  if (!(await hitRateLimit(`tpl-ai:${user.actualUserId || user.userId}`, 6, 60))) return res.status(429).json({ error: 'Too many requests — wait a minute', code: 'rate_limited' })

  try {
    const r = await aiTemplate({ mode: b.mode, category: b.category, language: b.language, brief: b.brief, draft: b.draft as never, uiLang: b.ui_lang || 'en' })
    // A name the person chose stays.
    const own = b.mode === 'improve' ? (b.draft?.name || '').trim() : ''
    const draft = { ...r.draft, name: own || r.draft.name, category: b.category, language: b.language }
    const issues = lintTemplate(draft)
    await db.from('template_assist_runs').insert({
      user_id: user.userId, actor_id: user.actualUserId || user.userId, action: b.mode, category: b.category, language: b.language, name: draft.name,
      result: { body: draft.body.slice(0, 1100), issues: issues.length },
    })
    return res.status(200).json({ draft, explanation: r.explanation, category_hint: r.category_hint || null, issues, score: approvalScore(issues) })
  } catch (e) {
    const msg = (e as Error)?.message || ''
    if (msg === 'ai_not_configured') return res.status(503).json({ error: 'AI is not configured on this platform', code: 'ai_not_configured' })
    console.error('[template-assistant] AI failed:', msg)
    return res.status(502).json({ error: 'The AI could not write a template — try again', code: 'ai_failed' })
  }
}
