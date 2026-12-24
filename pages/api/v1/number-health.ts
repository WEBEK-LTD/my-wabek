import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import { authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, PLAN_NO_API_ERROR, permissionDeniedError, MEMBER_FORBIDDEN_ERROR } from '@/lib/api-key-auth'
import { hasFeature } from '@/lib/number-health/server/access'
import { isWebInstance } from '@/lib/number-health/server/health'
import { isOffline, numberState } from '@/lib/number-state'
import { cloudSeverity, normQuality } from '@/lib/number-health/tiers'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

// GET /api/v1/number-health — health of every WhatsApp number of the account.
// Auth: X-API-Key (permission "send"). Plan: API access + number health (Starter+).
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
  if (!(await hasFeature(auth.userId, 'allow_number_health'))) return res.status(403).json({ error: 'Number health is not included in your plan', code: 'plan_feature', feature: 'allow_number_health' })

  const db = supabaseAdmin()
  const { data: insts, error } = await db.from('whatsapp_instances').select('*').eq('user_id', auth.userId).limit(100)
  if (error) return res.status(500).json({ error: 'Failed to load numbers' })
  const ids = (insts || []).map(i => i.id)
  const { data: states } = ids.length ? await db.from('number_health_state').select('*').in('instance_id', ids) : { data: [] as any[] }
  const byId = new Map((states || []).map((s: any) => [s.instance_id, s]))
  return res.status(200).json({
    numbers: (insts || []).map(i => {
      const s = byId.get(i.id) || {}
      const web = isWebInstance(i)
      return {
        instance_id: i.id,
        phone_number: i.phone_number || null,
        type: web ? 'wa_web' : 'cloud_api',
        connection_status: i.status,
        health: isOffline(numberState({ ...i, status: i.status, has_register_pin: !!i.register_pin })) ? 'critical' : web ? (s.web_score === null || s.web_score === undefined ? 'unknown' : s.web_score >= 80 ? 'ok' : s.web_score >= 60 ? 'warning' : 'critical')
          : cloudSeverity({ quality: s.quality_rating, status: s.number_status, flagged: s.flagged }),
        quality_rating: web ? null : normQuality(s.quality_rating),
        messaging_limit_tier: web ? null : s.messaging_limit_tier || null,
        number_status: web ? null : s.number_status || null,
        flagged: !!s.flagged,
        web_score: web ? (s.web_score ?? null) : null,
        last_checked_at: s.last_checked_at || null,
      }
    }),
  })
}
