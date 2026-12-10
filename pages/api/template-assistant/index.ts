import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { monthStartInTz } from '@/lib/tz-dates'
import { nhAccess } from '@/lib/number-health/server/access'
import { ownerTz } from '@/lib/number-health/server/costs'
import { resolveProvider } from '@/lib/wa-smart-send'

// GET /api/template-assistant — quota, the Cloud API numbers templates can be
// submitted to, and the latest runs.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'send_quality')
  if (!user) return
  let access
  try { access = await nhAccess(user.userId) } catch { return res.status(500).json({ error: 'Failed to load plan' }) }
  const db = supabaseAdmin()
  const since = monthStartInTz(new Date(), await ownerTz(db, user.userId)).toISOString()
  const [{ data: insts }, runsR, countR] = await Promise.all([
    db.from('whatsapp_instances').select('*').eq('user_id', user.userId).not('waba_id', 'is', null),
    db.from('template_assist_runs').select('id, action, category, language, name, result, created_at').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(10),
    db.from('template_assist_runs').select('id', { count: 'exact', head: true }).eq('user_id', user.userId).in('action', ['write', 'improve']).gte('created_at', since),
  ])
  const numbers = (insts || []).filter(i => resolveProvider(i) !== 'wa_web' && i.access_token).map(i => ({ id: i.id, name: i.display_name || i.name || null, phone_number: i.phone_number || null }))
  return res.status(200).json({
    access,
    used: countR.error ? 0 : countR.count || 0,
    limit: access.limits.template_assists_month,
    numbers,
    runs: runsR.error ? [] : runsR.data || [],
    not_migrated: !!(runsR.error && isMissingDbObject(runsR.error)),
    ai_configured: true,
  })
}
