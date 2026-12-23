import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { hitRateLimit } from '@/lib/middleware'
import { requireFeature } from '@/lib/number-health/server/access'
import { checkLimitUsage, isWebInstance, refreshCloudNumber, refreshWebNumber } from '@/lib/number-health/server/health'

// POST /api/number-health/refresh { instance_id } — check one number now
// (Graph API for Cloud numbers, our own data for WhatsApp Web). 1 per minute per number.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'send_quality', { write: false })
  if (!user) return
  if (!(await requireFeature(res, user.userId, 'allow_number_health'))) return
  const id = typeof req.body?.instance_id === 'string' ? req.body.instance_id : ''
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'instance_id required', code: 'invalid_instance' })
  const db = supabaseAdmin()
  const { data: inst } = await db.from('whatsapp_instances').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
  if (!inst || !(await memberMayUseInstance(db, user, id))) return res.status(404).json({ error: 'Number not found', code: 'not_found' })
  if (!(await hitRateLimit(`nh-refresh:${id}`, 1, 60))) return res.status(429).json({ error: 'Checked a moment ago — try again in a minute', code: 'rate_limited' })
  if (isWebInstance(inst)) {
    try { await refreshWebNumber(inst) } catch (e) { return res.status(500).json({ error: 'Check failed', code: 'check_failed', detail: (e as Error)?.message }) }
    return res.status(200).json({ ok: true })
  }
  const r = await refreshCloudNumber(inst)
  if (!r.ok) return res.status(502).json({ error: r.error === 'not_cloud' ? 'This number has no Cloud API credentials' : `Meta: ${r.error}`, code: r.error === 'not_cloud' ? 'not_cloud' : 'meta_error' })
  const { data: st } = await db.from('number_health_state').select('messaging_limit_tier').eq('instance_id', id).maybeSingle()
  await checkLimitUsage(inst, st?.messaging_limit_tier || null)
  return res.status(200).json({ ok: true })
}
