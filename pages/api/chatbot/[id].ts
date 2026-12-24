import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { readOnlyGuard } from '@/lib/platform-growth/trial/server'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanFeature } from '@/lib/middleware'
import { chatbotFlowSchema, keywordsForTrigger } from '@/lib/chatbot-engine'
import { isUuid } from '@/lib/crm/logic'

// Whitelisted, validated fields for PUT — never spread req.body into the row.
const updateSchema = chatbotFlowSchema.partial()

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'chatbot')
  if (!user) return
  const db = supabaseAdmin()
  const id = typeof req.query.id === 'string' ? req.query.id : ''

  if (!isUuid(id)) return res.status(404).json({ error: 'Flow not found' })
  const { data: flow, error: loadError } = await db.from('chatbot_flows').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
  if (loadError) {
    console.error('[chatbot] lookup error:', loadError.message)
    return res.status(500).json({ error: 'Could not load the flow' })
  }
  if (!flow) return res.status(404).json({ error: 'Flow not found' })

  if (req.method === 'GET') return res.status(200).json({ flow })

  if (req.method === 'PUT') {
    if (await readOnlyGuard(res, user.userId, 'chatbot_flows', id)) return // platform growth: over the Free limit after a trial
    const parsed = updateSchema.safeParse(req.body || {})
    if (!parsed.success) return res.status(400).json({ error: 'Invalid data', details: parsed.error.errors })
    const body = parsed.data

    if (body.is_active) {
      const allowed = await checkPlanFeature(user.userId, 'allow_chatbot')
      if (!allowed) {
        return res.status(403).json({
          error: 'Upgrade required',
          code: 'plan_feature',
          feature: 'allow_chatbot',
          detail: 'The Chatbot Builder is available on Pro and Business plans. Please upgrade to activate chatbot flows.',
          upgrade_required: true,
        })
      }
    }

    // A flow without a number answers on all numbers. After its number was deleted that must be chosen, not happen.
    const numberDeleted = !flow.instance_id && !!flow.former_instance_id
    if (numberDeleted && body.is_active && body.instance_id === undefined) {
      return res.status(409).json({ error: 'The WhatsApp number of this flow was deleted. Choose a number first.', code: 'number_removed' })
    }
    if (body.instance_id) {
      const { data: inst } = await db.from('whatsapp_instances').select('id')
        .eq('id', body.instance_id).eq('user_id', user.userId).maybeSingle()
      if (!inst) return res.status(400).json({ error: 'Instance not found' })
    }

    // Keywords only belong to keyword flows: stored keywords are cleared when
    // the trigger changes to anything else.
    const update: Record<string, unknown> = { ...body }
    if (body.trigger_type !== undefined || body.trigger_keywords !== undefined) {
      const kw = keywordsForTrigger(body.trigger_type ?? String(flow.trigger_type || 'keyword'), body.trigger_keywords ?? flow.trigger_keywords ?? [])
      if ('error' in kw) return res.status(400).json({ error: kw.error, code: 'keywords_required' })
      update.trigger_keywords = kw.keywords
    }

    const { data, error } = await db.from('chatbot_flows').update({
      ...update,
      ...(numberDeleted && body.instance_id !== undefined ? { former_instance_id: null } : {}),
      updated_at: new Date().toISOString(),
    }).eq('id', id).eq('user_id', user.userId).select().single()
    if (error) {
      console.error('[chatbot] update error:', error.message)
      return res.status(500).json({ error: 'Failed to update flow' })
    }
    return res.status(200).json({ flow: data })
  }

  if (req.method === 'DELETE') {
    const { error } = await db.from('chatbot_flows').delete().eq('id', id).eq('user_id', user.userId)
    if (error) {
      console.error('[chatbot] delete error:', error.message)
      return res.status(500).json({ error: 'Failed to delete flow' })
    }
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
