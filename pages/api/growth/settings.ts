import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail } from '@/lib/growth/api'
import { companyName, loadSettings, saveSettings, settingsProblem } from '@/lib/growth/settings'
import { getGrowthPlan } from '@/lib/growth/plan'
import { DEFAULT_TEXTS } from '@/lib/growth/messages'
import { resolveProvider } from '@/lib/wa-smart-send'

// GET  /api/growth/settings — settings of every growth feature, the plan's
//      growth flags / limits, the default customer texts and the numbers.
// PUT  /api/growth/settings — partial update ({ brand: {...} }, { cart: {...} }…).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res)
  if (!ctx) return
  try {
    if (req.method === 'PUT') {
      const problem = settingsProblem(req.body, await loadSettings(ctx.ownerId))
      if (problem) return res.status(400).json(problem)
      const settings = await saveSettings(ctx.ownerId, req.body || {})
      return res.status(200).json({ settings })
    }
    const [settings, plan, inst] = await Promise.all([
      loadSettings(ctx.ownerId),
      getGrowthPlan(ctx.ownerId),
      supabaseAdmin().from('whatsapp_instances').select('id, display_name, phone_number, status, is_default, instance_type, type').eq('user_id', ctx.ownerId).order('created_at'),
    ])
    const instances = (inst.data || []).map(i => ({
      id: i.id, name: i.display_name || null, phone: i.phone_number || null, connected: i.status === 'connected', is_default: !!i.is_default,
      provider: resolveProvider(i),
    }))
    return res.status(200).json({ settings, plan, defaults: DEFAULT_TEXTS, instances, company: await companyName(ctx.ownerId, settings) })
  } catch (e) {
    return dbFail(res, e, 'load growth settings')
  }
}
