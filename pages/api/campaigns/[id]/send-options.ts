import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { AUDIENCE_NOT_OPEN, audienceInAccess, recordAccess } from '@/lib/governance/scope'
import { nhAccess } from '@/lib/number-health/server/access'
import { loadSettings } from '@/lib/number-health/server/settings'
import { abWinner, type AbMetric } from '@/lib/number-health/optimize'

const schema = z.object({
  respect_send_rules: z.boolean().optional(),
  use_best_time: z.boolean().optional(),
  ab_enabled: z.boolean().optional(),
  ab_test_percent: z.number().int().min(2).max(50).optional(),
  ab_wait_hours: z.number().int().min(1).max(72).optional(),
  ab_metric: z.enum(['reply', 'click']).optional(),
  ab_variant_b: z.object({
    message: z.string().max(4096).nullable().optional(),
    template_name: z.string().regex(/^[a-z0-9_]{1,512}$/).nullable().optional(),
    template_language: z.string().max(10).nullable().optional(),
    template_variables: z.array(z.string().max(500)).max(20).nullable().optional(),
  }).nullable().optional(),
})

const EDITABLE = ['draft', 'scheduled', 'paused']

// Per-campaign options of the send-quality features:
//   GET  → options, plan access, A/B results so far, recipients waiting (quiet hours / best time)
//   PUT  → update (A/B settings only before the test starts)
//   POST { action: 'decide_now' } → pick the A/B winner now instead of after the wait
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'campaigns')
  if (!user) return
  const id = typeof req.query.id === 'string' ? req.query.id : ''
  const db = supabaseAdmin()
  const { data: campaign } = await db.from('campaigns').select('id, status, instance_id, scheduled_at, meta, template_name, message, contact_filter').eq('id', id).eq('user_id', user.userId).maybeSingle()
  if (!campaign) return res.status(404).json({ error: 'Campaign not found' })
  if (req.method !== 'GET' && !audienceInAccess(await recordAccess(user), campaign.contact_filter?.limit)) return res.status(403).json(AUDIENCE_NOT_OPEN)
  let access
  try { access = await nhAccess(user.userId) } catch { return res.status(500).json({ error: 'Failed to load plan' }) }

  const load = async () => {
    const { data, error } = await db.from('campaign_send_options').select('*').eq('campaign_id', id).maybeSingle()
    if (error && isMissingDbObject(error)) return { options: null, notMigrated: true }
    return { options: data, notMigrated: false }
  }

  if (req.method === 'GET') {
    const { options, notMigrated } = await load()
    if (notMigrated) return res.status(200).json({ access, options: null, not_migrated: true })
    const settings = await loadSettings(user.userId)
    let ab = null
    if (options?.ab_enabled) {
      const { data: stats } = await db.rpc('nh_ab_stats', { p_owner: user.userId, p_campaign: id })
      const row = (v: 'A' | 'B') => { const r = ((stats || []) as any[]).find(x => x.variant === v); return { sent: Number(r?.sent) || 0, replies: Number(r?.replies) || 0, clicks: Number(r?.clicks) || 0 } }
      const A = row('A'), B = row('B')
      ab = { A, B, ...abWinner(A, B, (options.ab_metric as AbMetric) || 'reply'), state: options.ab_state, winner: options.ab_winner, decide_at: options.ab_results?.decide_at || null, test_size: options.ab_test_size }
    }
    const { data: deferred } = await db.from('campaign_deferred_sends').select('reason, not_before').eq('campaign_id', id).is('done_at', null).limit(5000)
    const waiting: Record<string, number> = {}
    for (const d of deferred || []) waiting[d.reason] = (waiting[d.reason] || 0) + 1
    const next = (deferred || []).map(d => d.not_before).sort()[0] || null
    return res.status(200).json({
      access, options, ab, waiting, next_deferred_at: next,
      account_rules: { saved: settings.saved, enabled: settings.rules_enabled, rules: settings.rules, budget: settings.monthly_budget },
      campaign: { status: campaign.status, paused_reason: (campaign.meta as any)?.paused_reason || null, resume_at: (campaign.meta as any)?.resume_at || null, scheduled_at: campaign.scheduled_at },
    })
  }

  if (req.method === 'PUT') {
    const parsed = schema.safeParse(req.body || {})
    if (!parsed.success) return res.status(400).json({ error: 'Invalid options', code: 'invalid', details: parsed.error.errors })
    const b = parsed.data
    const f = access.features
    const deny = (feature: string) => res.status(403).json({ error: 'Upgrade required', code: 'plan_feature', feature, upgrade_required: true })
    if (b.use_best_time && !f.allow_best_send_time) return deny('allow_best_send_time')
    if (b.ab_enabled && !f.allow_ab_tests) return deny('allow_ab_tests')
    if (b.respect_send_rules !== undefined && !f.allow_send_rules) return deny('allow_send_rules')
    const { options, notMigrated } = await load()
    if (notMigrated) return res.status(503).json({ error: 'Not available yet', code: 'not_migrated' })
    const abTouched = ['ab_enabled', 'ab_test_percent', 'ab_wait_hours', 'ab_metric', 'ab_variant_b'].some(k => (b as Record<string, unknown>)[k] !== undefined)
    if (abTouched && (options?.ab_state || !EDITABLE.includes(campaign.status))) return res.status(409).json({ error: 'The A/B test has already started', code: 'ab_locked' })
    if ((b.use_best_time !== undefined || b.respect_send_rules !== undefined) && !EDITABLE.includes(campaign.status)) return res.status(409).json({ error: 'Pause the campaign to change this', code: 'campaign_running' })
    if (b.ab_enabled) {
      const v = b.ab_variant_b ?? options?.ab_variant_b
      if (!v || !((v.message || '').trim() || (v.template_name || '').trim())) return res.status(400).json({ error: 'Variant B needs a message or a template', code: 'variant_required' })
    }
    const { data, error } = await db.from('campaign_send_options').upsert({
      campaign_id: id, user_id: user.userId, ...b, updated_at: new Date().toISOString(),
    }, { onConflict: 'campaign_id' }).select().maybeSingle()
    if (error) return res.status(500).json({ error: 'Failed to save options', code: 'save_failed' })
    return res.status(200).json({ options: data })
  }

  if (req.method === 'POST') {
    if (req.body?.action !== 'decide_now') return res.status(400).json({ error: 'Unknown action' })
    const { options } = await load()
    if (!options || options.ab_state !== 'waiting') return res.status(409).json({ error: 'No A/B test is waiting', code: 'not_waiting' })
    const nowIso = new Date().toISOString()
    await db.from('campaign_send_options').update({ ab_results: { ...(options.ab_results || {}), decide_at: nowIso }, updated_at: nowIso }).eq('campaign_id', id)
    if (campaign.status === 'scheduled') await db.from('campaigns').update({ scheduled_at: nowIso, updated_at: nowIso }).eq('id', id).eq('user_id', user.userId).eq('status', 'scheduled')
    return res.status(200).json({ ok: true })
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
