import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { getUserPlan } from '@/lib/middleware'
import { normalizeBotSettings } from '@/lib/channels/bot-routing'

// Bots and AI per channel account (lib/channels/bots.ts, migration 330).
//   GET → { accounts: [{ id, channel, name, status, settings }],
//           numbers: [{ id, name, ai_enabled, agent_enabled }],   // WhatsApp numbers whose AI configuration a channel can use
//           plan: { chatbot, ai, ai_agent, automation, ai_insights } }
//   PUT { account_id, settings: { automation, ai_insights, chatbot, ai_reply, ai_agent, config_instance_id } } → { settings }
// Area `channels` (edit for PUT), plan allow_omnichannel. The engines still
// check allow_chatbot / allow_ai / allow_ai_agent / AI quotas on every message.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') { res.setHeader('Allow', 'GET, PUT'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_omnichannel', write: req.method === 'PUT' })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      const [accRes, instRes, aiRes, agentRes, plan] = await Promise.all([
        db.from('channel_accounts').select('id, channel, name, status, bot_settings').eq('user_id', ownerId).order('created_at'),
        db.from('whatsapp_instances').select('id, display_name, phone_number').eq('user_id', ownerId).order('created_at'),
        db.from('ai_settings').select('instance_id, is_enabled').eq('user_id', ownerId),
        db.from('ai_agent_configs').select('instance_id, enabled').eq('user_id', ownerId),
        getUserPlan(ownerId),
      ])
      if (accRes.error) return chDbError(res, accRes.error, 'bot settings load')
      const ai = new Map(((aiRes.data || []) as { instance_id: string; is_enabled: boolean }[]).map(r => [r.instance_id, r.is_enabled === true]))
      const agent = new Map(((agentRes.data || []) as { instance_id: string; enabled: boolean }[]).map(r => [r.instance_id, r.enabled === true]))
      const has = (k: string) => !plan || (plan as Record<string, unknown>)[k] === true
      const numbers = new Set((instRes.data || []).map(i => i.id as string))
      // A number that was deleted since is no choice any more.
      const settingsOf = (raw: unknown) => { const v = normalizeBotSettings(raw); return v.config_instance_id && !instRes.error && !numbers.has(v.config_instance_id) ? { ...v, config_instance_id: null } : v }
      return res.status(200).json({
        accounts: ((accRes.data || []) as { id: string; channel: string; name: string; status: string; bot_settings: unknown }[])
          .map(a => ({ id: a.id, channel: a.channel, name: a.name, status: a.status, settings: settingsOf(a.bot_settings) })),
        numbers: ((instRes.data || []) as { id: string; display_name: string | null; phone_number: string | null }[])
          .map(i => ({ id: i.id, name: i.display_name || i.phone_number || i.id.slice(0, 8), ai_enabled: ai.get(i.id) === true, agent_enabled: agent.get(i.id) === true })),
        plan: { chatbot: has('allow_chatbot'), ai: has('allow_ai'), ai_agent: has('allow_ai_agent'), automation: has('allow_crm'), ai_insights: has('allow_ai') },
      })
    }

    const b = (req.body || {}) as { account_id?: unknown; settings?: unknown }
    if (typeof b.account_id !== 'string' || !UUID.test(b.account_id)) return res.status(400).json({ error: 'account_id required', code: 'invalid_account' })
    const settings = normalizeBotSettings(b.settings)
    if (settings.config_instance_id) {
      const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', settings.config_instance_id).eq('user_id', ownerId).maybeSingle()
      // Without an AI option nobody uses the number: a deleted one is forgotten.
      if (!inst && (settings.ai_reply || settings.ai_agent)) return res.status(400).json({ error: 'Unknown WhatsApp number', code: 'invalid_number' })
      if (!inst) settings.config_instance_id = null
    }
    if ((settings.ai_reply || settings.ai_agent) && !settings.config_instance_id) return res.status(400).json({ error: 'Choose the WhatsApp number whose AI settings this channel uses', code: 'number_required' })
    const { data, error } = await db.from('channel_accounts').update({ bot_settings: settings, updated_at: new Date().toISOString() })
      .eq('id', b.account_id).eq('user_id', ownerId).select('id').maybeSingle()
    if (error) return chDbError(res, error, 'bot settings save')
    if (!data) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    return res.status(200).json({ settings })
  } catch (e) {
    return chDbError(res, e, 'bot settings')
  }
}
