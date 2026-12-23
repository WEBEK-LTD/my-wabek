import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, check, isUuid, ownContact, featureOn } from '@/lib/ai-crm/server'
import { analyzeContact } from '@/lib/ai-crm/analysis'
import { recordAccess, recordVisible, threadRowsInScope } from '@/lib/governance/scope'

/**
 * GET  /api/ai-crm/insights?contact_ids=a,b,… (≤ 100) — sentiment + buying intent per contact
 *      (inbox badges and filters). Empty map when the feature is off.
 * POST /api/ai-crm/insights { contact_id } — analyse now (sentiment / intent and field suggestions).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, ['inbox', 'crm', 'contacts'])
  if (!ctx) return
  try {
    const access = await recordAccess(ctx.user)
    if (req.method === 'POST') {
      const id = (req.body || {}).contact_id
      if (!isUuid(id)) return res.status(400).json({ error: 'contact_id is required', code: 'invalid_fields' })
      if (!featureOn(ctx.access, ctx.settings, 'sentiment') && !featureOn(ctx.access, ctx.settings, 'extraction')) {
        return res.status(403).json({ error: 'Your plan does not include conversation insights', code: 'plan_feature', feature: 'allow_ai_sentiment', upgrade_required: !ctx.access.features.sentiment })
      }
      if (!(await ownContact(ctx.db, ctx.ownerId, id, 'id')) || !(await recordVisible(access, 'contact', id))) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
      const r = await analyzeContact(ctx.ownerId, id, { force: true })
      if (r.skipped === 'quota') return res.status(429).json({ error: 'Monthly AI limit reached for this feature', code: 'quota_exceeded' })
      if (r.skipped === 'ai_not_configured') return res.status(503).json({ error: 'AI is not configured', code: 'ai_not_configured' })
      const { data } = await ctx.db.from('ai_conversation_insights').select('*').eq('user_id', ctx.ownerId).eq('contact_id', id).maybeSingle()
      return res.status(200).json({ insight: data || null, suggested: r.suggested, applied: r.applied, skipped: r.skipped || null })
    }
    const ids = String(req.query.contact_ids || '').split(',').filter(isUuid).slice(0, 100)
    if (!ids.length || !featureOn(ctx.access, ctx.settings, 'sentiment')) return res.status(200).json({ insights: {} })
    const rows = (check(await ctx.db.from('ai_conversation_insights').select('contact_id, sentiment, sentiment_score, intent, intent_score, reasons, language, analyzed_at')
      .eq('user_id', ctx.ownerId).in('contact_id', ids)) || []) as { contact_id: string }[]
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ insights: Object.fromEntries((await threadRowsInScope(access, rows)).map(r => [r.contact_id, r])) })
  } catch (e) {
    return sendError(res, e)
  }
}
