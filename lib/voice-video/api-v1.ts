// Public REST API auth (/api/v1/voice/*, /api/v1/ai-videos/*): API key
// (X-API-Key / Authorization: Bearer) or a dashboard session. The key needs
// crm:read for GET and crm:write for writes; team members need the
// "AI phone bot, call logs and AI videos" section; the plan needs the feature.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError,
} from '@/lib/api-key-auth'
import { planAccess, type DB } from './server'
import type { VvAccess } from './plan'
import { apiRecordAccess, type RecordAccess } from '@/lib/governance/scope'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export async function v1Auth(req: NextApiRequest, res: NextApiResponse, feature: 'voice' | 'video'): Promise<{ db: DB; userId: string; access: VvAccess; records: RecordAccess } | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: feature === 'voice' ? '/api/v1/voice' : '/api/v1/ai-videos' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'crm:write' : 'crm:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'voice_video', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  const access = await planAccess(auth.userId).catch(() => null)
  if (!access?.[feature]) {
    const f = feature === 'voice' ? 'allow_voice_bot' : 'allow_ai_videos'
    res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: f, upgrade_required: true })
    return null
  }
  return { db: supabaseAdmin(), userId: auth.userId, access, records: await apiRecordAccess(auth) }
}

/** Public shape of a call (no internal state / provider URLs). */
export function callOut(c: Record<string, any>) {
  return {
    id: c.id, number_id: c.number_id, provider: c.provider, from: c.from_number, to: c.to_number, contact_id: c.contact_id,
    status: c.status, outcome: c.outcome, language: c.language, started_at: c.started_at, ended_at: c.ended_at,
    duration_seconds: c.duration_seconds, billable_minutes: c.billable_minutes, summary: c.summary, agreed: c.agreed,
    appointment_id: c.appointment_id, order_id: c.order_id, deal_id: c.deal_id, callback_task_id: c.callback_task_id,
    voicemail: c.voicemail, has_recording: !!(c.recording_path || c.recording_url), followup_status: c.followup_status,
  }
}

export function videoOut(v: Record<string, any>, landing: string) {
  return {
    id: v.id, campaign_id: v.campaign_id, template_id: v.template_id, contact_id: v.contact_id, phone: v.phone, name: v.customer_name,
    status: v.status, error: v.error, ai_generated: v.ai_generated, landing_url: landing, views: v.views, plays: v.plays, cta_clicks: v.cta_clicks,
    first_viewed_at: v.first_viewed_at, sent_at: v.sent_at, created_at: v.created_at,
  }
}
