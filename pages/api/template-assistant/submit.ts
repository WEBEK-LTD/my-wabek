import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { resolveProvider } from '@/lib/wa-smart-send'
import { requireFeature } from '@/lib/number-health/server/access'
import { createMessageTemplate, GraphError } from '@/lib/number-health/server/graph'
import { lintTemplate, toMetaComponents, type TemplateDraft } from '@/lib/number-health/template-lint'

const schema = z.object({
  instance_id: z.string().uuid(),
  draft: z.object({
    name: z.string().max(512),
    category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION']),
    language: z.string().max(10),
    header: z.string().max(200).nullable().optional(),
    body: z.string().max(2000).default(''),
    footer: z.string().max(200).nullable().optional(),
    buttons: z.array(z.object({ type: z.enum(['QUICK_REPLY', 'URL', 'PHONE_NUMBER']), text: z.string().max(60), url: z.string().max(2000).optional(), phone_number: z.string().max(30).optional() })).max(10).optional(),
    samples: z.record(z.string().max(200)).optional(),
    auth: z.object({ security: z.boolean(), expires: z.number().int().min(1).max(90).nullable() }).optional(),
  }),
})

// POST /api/template-assistant/submit — create the template on the number's
// WhatsApp Business Account (POST /{waba-id}/message_templates). Blocked
// while the linter reports errors. Meta reviews it (status PENDING).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'send_quality')
  if (!user) return
  if (!(await requireFeature(res, user.userId, 'allow_template_assistant'))) return
  const parsed = schema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ error: 'Invalid template', code: 'invalid', details: parsed.error.errors })
  const draft = parsed.data.draft as TemplateDraft
  const errors = lintTemplate(draft).filter(i => i.severity === 'error')
  if (errors.length) return res.status(400).json({ error: 'Fix the errors first', code: 'lint_errors', issues: errors })

  const db = supabaseAdmin()
  const { data: inst } = await db.from('whatsapp_instances').select('*').eq('id', parsed.data.instance_id).eq('user_id', user.userId).maybeSingle()
  if (!inst) return res.status(404).json({ error: 'Number not found', code: 'not_found' })
  if (resolveProvider(inst) === 'wa_web' || !inst.waba_id || !inst.access_token) return res.status(400).json({ error: 'Templates need a Cloud API number', code: 'not_cloud' })

  try {
    const r = await createMessageTemplate(String(inst.waba_id), String(inst.access_token), {
      name: draft.name, language: draft.language, category: draft.category, components: toMetaComponents(draft),
    })
    await db.from('template_assist_runs').insert({
      user_id: user.userId, actor_id: user.actualUserId || user.userId, action: 'submit', category: draft.category, language: draft.language, name: draft.name,
      result: { id: r.id || null, status: r.status || null, meta_category: r.category || null, instance_id: inst.id },
    })
    await logAction({ userId: user.userId, action: 'template_submitted', resource: 'whatsapp_instances', resourceId: inst.id, details: { name: draft.name, status: r.status } })
    return res.status(200).json({ ok: true, id: r.id || null, status: r.status || 'PENDING', category: r.category || draft.category })
  } catch (e) {
    const msg = e instanceof GraphError ? e.message : (e as Error)?.message || 'error'
    return res.status(502).json({ error: msg, code: 'meta_error' })
  }
}
