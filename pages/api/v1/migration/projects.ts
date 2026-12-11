// Public API — "we migrate you" projects of the account (#130), read-only.
//   GET /api/v1/migration/projects   (crm:read)
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import { authenticateApiKey, apiAuthMemberCan, apiKeyHasPermission, apiPlanAllowed, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError } from '@/lib/api-key-auth'
import { checklistProgress } from '@/lib/migration/service'
import { customerView } from '@/lib/migration/server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (handleCors(req, res)) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await ipLimiter(req, res))) return
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/migration' })
  if (!auth) return res.status(401).json({ error: 'Invalid API key', code: 'unauthorized' })
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return
  if (!(await apiPlanAllowed(auth))) return res.status(403).json(PLAN_NO_API_ERROR)
  if (!apiKeyHasPermission(auth, 'crm:read')) return res.status(403).json(permissionDeniedError('crm:read'))
  if (!(await apiAuthMemberCan(auth, 'migration', 'GET'))) return res.status(403).json(MEMBER_FORBIDDEN_ERROR)
  const { data, error } = await supabaseAdmin().from('migration_projects').select('*').eq('user_id', auth.userId).order('created_at', { ascending: false }).limit(50)
  if (error) return res.status(500).json({ error: 'Could not load projects', code: 'server_error' })
  return res.status(200).json({
    data: (data || []).map(p => {
      const v = customerView(p) as Record<string, unknown>
      return {
        id: v.id, status: v.status, source_crm: v.source_crm, data_size: v.data_size, record_types: v.record_types,
        scheduled_at: v.scheduled_at, billing: v.billing, price: Number(v.price), currency: v.currency,
        checklist: v.checklist, progress: checklistProgress(p.checklist), customer_note: v.customer_note,
        created_at: v.created_at, updated_at: v.updated_at, completed_at: v.completed_at,
      }
    }),
  })
}
