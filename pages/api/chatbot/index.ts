import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { v4 as uuidv4 } from 'uuid'
import { checkPlanFeature, getUserPlanOrThrow } from '@/lib/middleware'
import { chatbotFlowSchema, keywordsForTrigger } from '@/lib/chatbot-engine'
import { withFormerNumbers } from '@/lib/number-removal'
import { planLimitValue } from '@/lib/plan-limits'

// POST: same validation as PUT (whitelisted fields, sizes, trigger types).
const createSchema = chatbotFlowSchema.extend({
  trigger_type: chatbotFlowSchema.shape.trigger_type.default('keyword'),
  trigger_keywords: chatbotFlowSchema.shape.trigger_keywords.default([]),
  nodes: chatbotFlowSchema.shape.nodes.default([]),
  edges: chatbotFlowSchema.shape.edges.default([]),
  is_active: chatbotFlowSchema.shape.is_active.default(true),
  priority: chatbotFlowSchema.shape.priority.optional(),
})

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'chatbot')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await db.from('chatbot_flows').select('*').eq('user_id', user.userId).order('created_at', { ascending: false })
    if (error) {
      console.error('[chatbot] list error:', error.message)
      return res.status(500).json({ error: 'Could not load the flows' })
    }
    return res.status(200).json({ flows: await withFormerNumbers(db, user.userId, data || []) })
  }

  if (req.method === 'POST') {
    // Premium feature gate (Wix review requirement): Chatbot Builder is a
    // Pro+ feature. Free/Starter plans (or no plan assigned) must not be
    // able to create chatbot flows.
    const allowed = await checkPlanFeature(user.userId, 'allow_chatbot')
    if (!allowed) {
      return res.status(403).json({
        error: 'Upgrade required',
        code: 'plan_feature',
        feature: 'allow_chatbot',
        detail: 'The Chatbot Builder is available on Pro and Business plans. Please upgrade to create chatbot flows.',
        upgrade_required: true,
      })
    }

    // Max flows limit. No plan / expired plan → the Free plan's limit (like
    // checkPlanFeature); a lookup error blocks instead of skipping the limit.
    let plan: Record<string, unknown> | null
    try {
      plan = await getUserPlanOrThrow(user.userId)
    } catch (e) {
      console.error('[chatbot] plan lookup failed:', e)
      return res.status(500).json({ error: 'Could not check your plan', code: 'server_error' })
    }
    const maxFlows = plan ? planLimitValue(plan, 'max_chatbot_flows') : -1
    if (maxFlows >= 0) {
      const { count, error: countErr } = await db.from('chatbot_flows').select('id', { count: 'exact', head: true }).eq('user_id', user.userId)
      if (countErr || count === null) {
        console.error('[chatbot] flow count failed:', countErr?.message)
        return res.status(500).json({ error: 'Could not check your plan', code: 'server_error' })
      }
      if (count >= maxFlows) {
        return res.status(403).json({
          error: 'Plan limit reached',
          code: 'plan_limit',
          limit: maxFlows,
          detail: `You've reached your plan's chatbot flow limit (${maxFlows}). Please upgrade to create more.`,
          upgrade_required: true,
        })
      }
    }

    const parsed = createSchema.safeParse(req.body || {})
    if (!parsed.success) return res.status(400).json({ error: 'Invalid data', details: parsed.error.errors })
    const body = parsed.data

    const kw = keywordsForTrigger(body.trigger_type, body.trigger_keywords)
    if ('error' in kw) return res.status(400).json({ error: kw.error, code: 'keywords_required' })

    if (body.instance_id) {
      const { data: inst } = await db.from('whatsapp_instances').select('id')
        .eq('id', body.instance_id).eq('user_id', user.userId).maybeSingle()
      if (!inst) return res.status(400).json({ error: 'Instance not found' })
    }

    const { data, error } = await db.from('chatbot_flows').insert({
      id: uuidv4(),
      user_id: user.userId,
      name: body.name,
      description: body.description ?? null,
      trigger_type: body.trigger_type,
      trigger_keywords: kw.keywords,
      instance_id: body.instance_id || null,
      nodes: body.nodes,
      edges: body.edges,
      is_active: body.is_active,
      ...(body.priority !== undefined ? { priority: body.priority } : {}),
    }).select().single()

    if (error) {
      console.error('[chatbot] create error:', error.message)
      return res.status(500).json({ error: 'Failed to create flow' })
    }
    return res.status(201).json({ flow: data })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
