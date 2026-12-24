import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { applyCampaignFilter, type CampaignContactFilter } from '@/lib/segments'
import { requireFeature } from '@/lib/number-health/server/access'
import { ownAudience, recordAccess } from '@/lib/governance/scope'
import { loadRates, monthSpent } from '@/lib/number-health/server/costs'
import { loadSettings } from '@/lib/number-health/server/settings'
import { budgetCheck, countMarkets, estimateCost, PRICING_CATEGORIES, type PricingCategory } from '@/lib/number-health/pricing'
import { resolveProvider } from '@/lib/wa-smart-send'

// POST /api/messaging-costs/estimate { campaign_id } | { filter } , category?
// Cost of sending one template message to the audience, by market. WhatsApp
// Web numbers cost nothing with Meta (estimate 0).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'send_quality', { write: false })
  if (!user) return
  if (!(await requireFeature(res, user.userId, 'allow_messaging_cost'))) return
  const db = supabaseAdmin()
  const b = req.body || {}
  const category: PricingCategory = PRICING_CATEGORIES.includes(b.category) ? b.category : 'marketing'
  let filter = ownAudience<CampaignContactFilter>(await recordAccess(user), { ...(b.filter && typeof b.filter === 'object' ? b.filter : {}), limit: undefined })
  let free = false
  if (typeof b.campaign_id === 'string') {
    const { data: c } = await db.from('campaigns').select('id, contact_filter, instance_id').eq('id', b.campaign_id).eq('user_id', user.userId).maybeSingle()
    if (!c) return res.status(404).json({ error: 'Campaign not found', code: 'not_found' })
    filter = (c.contact_filter || {}) as CampaignContactFilter
    const { data: inst } = await db.from('whatsapp_instances').select('*').eq('id', c.instance_id).eq('user_id', user.userId).maybeSingle()
    free = !!inst && resolveProvider(inst) === 'wa_web'
  }
  const phones: string[] = []
  let truncated = false
  for (let from = 0; ; from += 1000) {
    if (from >= 100_000) { truncated = true; break }
    const { data, error } = await applyCampaignFilter(db.from('contacts').select('phone').eq('user_id', user.userId).eq('is_blocked', false).eq('opted_out', false), filter)
      .order('id').range(from, from + 999)
    if (error) return res.status(500).json({ error: 'Failed to load the audience' })
    phones.push(...(data || []).map((r: { phone: string | null }) => r.phone || ''))
    if (!data || data.length < 1000) break
  }
  const { book } = await loadRates()
  const est = free ? { total: 0, lines: [] } : estimateCost(book, countMarkets(phones), category)
  const settings = await loadSettings(user.userId)
  const spent = await monthSpent(db, user.userId)
  return res.status(200).json({
    recipients: phones.length, truncated, category, currency: 'USD', free_channel: free, ...est,
    budget: { amount: settings.monthly_budget, spent, ...budgetCheck(settings.monthly_budget, spent, est.total) },
  })
}
