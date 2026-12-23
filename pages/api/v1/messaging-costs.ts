import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import { authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, PLAN_NO_API_ERROR, permissionDeniedError, MEMBER_FORBIDDEN_ERROR } from '@/lib/api-key-auth'
import { hasFeature } from '@/lib/number-health/server/access'
import { round6 } from '@/lib/number-health/pricing'
import { apiRecordAccess, applyContactAccess, innerContact } from '@/lib/governance/scope'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

// GET /api/v1/messaging-costs?from=ISO&to=ISO&campaign_id=&contact_id=&limit=&offset=
// Per-message Meta cost recorded from status webhooks (USD). Max 31 days, 1000 rows a page.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (handleCors(req, res)) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await ipLimiter(req, res))) return
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1' })
  if (!auth) return res.status(401).json({ error: 'Invalid API key' })
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return
  if (!(await apiPlanAllowed(auth))) return res.status(403).json(PLAN_NO_API_ERROR)
  if (!apiKeyHasPermission(auth, 'send')) return res.status(403).json(permissionDeniedError('send'))
  if (!(await apiAuthMemberCan(auth, 'send_quality', 'GET'))) return res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' })
  if (!(await hasFeature(auth.userId, 'allow_messaging_cost'))) return res.status(403).json({ error: 'Messaging cost is not included in your plan', code: 'plan_feature', feature: 'allow_messaging_cost' })

  const q = req.query
  const to = typeof q.to === 'string' && !Number.isNaN(Date.parse(q.to)) ? new Date(q.to) : new Date()
  const from = typeof q.from === 'string' && !Number.isNaN(Date.parse(q.from)) ? new Date(q.from) : new Date(to.getTime() - 30 * 86400_000)
  if (to.getTime() - from.getTime() > 31 * 86400_000 || from > to) return res.status(400).json({ error: 'from/to must span at most 31 days', code: 'invalid_range' })
  const limit = Math.min(1000, Math.max(1, parseInt(String(q.limit || '500'), 10) || 500))
  const offset = Math.max(0, parseInt(String(q.offset || '0'), 10) || 0)
  const uuid = /^[0-9a-f-]{36}$/i

  const access = await apiRecordAccess(auth)
  let query = applyContactAccess(supabaseAdmin().from('message_costs')
    .select(innerContact('wa_message_id, campaign_id, contact_id, instance_id, market, category, pricing_type, billable, amount, currency, created_at', access), { count: 'exact' })
    .eq('user_id', auth.userId).gte('created_at', from.toISOString()).lte('created_at', to.toISOString()), access)
  if (typeof q.campaign_id === 'string' && uuid.test(q.campaign_id)) query = query.eq('campaign_id', q.campaign_id)
  if (typeof q.contact_id === 'string' && uuid.test(q.contact_id)) query = query.eq('contact_id', q.contact_id)
  const { data, error, count } = await query.order('created_at', { ascending: false }).range(offset, offset + limit - 1)
  if (error) return res.status(500).json({ error: 'Failed to load costs' })
  const rows = ((data || []) as unknown as Record<string, unknown>[]).map(r => ({ ...r, amount: Number(r.amount) }))
  return res.status(200).json({
    from: from.toISOString(), to: to.toISOString(), currency: 'USD', total_rows: count ?? rows.length, limit, offset,
    page_total: round6(rows.reduce((s, r) => s + r.amount, 0)),
    costs: rows,
  })
}
