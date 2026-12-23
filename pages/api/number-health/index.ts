import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { dayKeyInTz, dayStartInTz } from '@/lib/tz-dates'
import { getAllowedInstances } from '@/lib/inbox-access'
import { alertsOfNumbers, nhAccess } from '@/lib/number-health/server/access'
import { bulkSentSince, isWebInstance, recipients24h, refreshWebNumber } from '@/lib/number-health/server/health'
import { ownerTz } from '@/lib/number-health/server/costs'
import { cloudSeverity, currentRestriction, limitUsagePct, normQuality } from '@/lib/number-health/tiers'
import { isOffline, numberState } from '@/lib/number-state'
import { webHealthScore } from '@/lib/number-health/web-score'
import { capToday, schedule, warmupStatus, type WarmupPlan } from '@/lib/number-health/warmup'

// GET /api/number-health — every number of the account with its health,
// history (30 days), warm-up plan and the latest alerts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'send_quality')
  if (!user) return
  const db = supabaseAdmin()
  const ownerId = user.userId

  let access
  try { access = await nhAccess(ownerId) } catch { return res.status(500).json({ error: 'Failed to load plan' }) }
  if (!access.features.allow_number_health) {
    return res.status(200).json({ access, numbers: [], alerts: [], locked: true })
  }

  // A team member limited to some numbers sees those only.
  const allowed = await getAllowedInstances(db, user.actualUserId || ownerId, ownerId)
  let q = db.from('whatsapp_instances').select('*').eq('user_id', ownerId)
  if (allowed) q = q.in('id', allowed)
  const { data: insts, error } = await q.order('created_at', { ascending: true }).limit(50)
  if (error) return res.status(500).json({ error: 'Failed to load numbers' })
  const ids = (insts || []).map(i => i.id)

  const since30 = new Date(Date.now() - 30 * 86400_000).toISOString()
  let alertsQ = db.from('number_health_alerts').select('id, instance_id, kind, severity, details, channels, created_at, read_at').eq('user_id', ownerId)
  if (allowed) alertsQ = alertsQ.or(alertsOfNumbers(allowed))
  const [statesR, eventsR, alertsR, warmR] = await Promise.all([
    ids.length ? db.from('number_health_state').select('*').in('instance_id', ids) : Promise.resolve({ data: [], error: null }),
    ids.length ? db.from('number_health_events').select('instance_id, source, event, quality_rating, messaging_limit_tier, number_status, web_score, created_at').in('instance_id', ids).gte('created_at', since30).order('created_at', { ascending: false }).limit(300) : Promise.resolve({ data: [], error: null }),
    alertsQ.order('created_at', { ascending: false }).limit(30),
    ids.length ? db.from('number_warmup_plans').select('*').in('instance_id', ids) : Promise.resolve({ data: [], error: null }),
  ])
  const notMigrated = [statesR, eventsR, alertsR, warmR].some(r => r.error && isMissingDbObject(r.error))
  const failed = [statesR, eventsR, alertsR, warmR].find(r => r.error && !isMissingDbObject(r.error))
  if (failed?.error) return res.status(500).json({ error: 'Failed to load health data' })

  const states = new Map(((statesR.data || []) as any[]).map(s => [s.instance_id, s]))
  const warm = new Map(((warmR.data || []) as any[]).map(w => [w.instance_id, w]))
  const tz = await ownerTz(db, ownerId)
  const today = dayKeyInTz(new Date(), tz)

  const numbers = await Promise.all((insts || []).map(async inst => {
    const web = isWebInstance(inst)
    let st = states.get(inst.id) || null
    // WhatsApp Web numbers never checked yet: compute the score now (small accounts only).
    if (web && !st?.web_stats && !notMigrated && (insts || []).length <= 5) {
      try { await refreshWebNumber(inst); const { data } = await db.from('number_health_state').select('*').eq('instance_id', inst.id).maybeSingle(); st = data } catch { /* shown as not checked */ }
    }
    let usage: { recipients: number; pct: number | null } | null = null
    if (!web && st?.messaging_limit_tier) {
      try { const n = await recipients24h(db, inst); usage = { recipients: n, pct: limitUsagePct(n, st.messaging_limit_tier) } } catch { usage = null }
    }
    let webScore = null
    if (web) {
      const stats = st?.web_stats || null
      webScore = stats ? { ...webHealthScore(stats), stats } : null
    }
    const plan = warm.get(inst.id) as (WarmupPlan & { id: string }) | undefined
    let warmup = null
    if (plan) {
      const t = capToday(plan, today)
      let sentToday = 0
      if (t.cap !== null) {
        sentToday = await bulkSentSince(db, ownerId, inst.id, dayStartInTz(new Date(), tz))
      }
      warmup = { ...plan, status: warmupStatus(plan, today), today: t, sent_today: sentToday, schedule: schedule(plan) }
    }
    const state = numberState({ ...inst, status: inst.status, has_register_pin: !!inst.register_pin })
    // A number that sends nothing is not healthy, whatever its last rating says.
    const severity = state === 'activating' || state === 'reconnecting' ? 'info'
      : isOffline(state) ? 'critical'
      : web
      ? (webScore ? webScore.severity : 'info')
      : cloudSeverity({ quality: st?.quality_rating, status: st?.number_status, usagePct: usage?.pct ?? null, flagged: st?.flagged })
    return {
      id: inst.id,
      name: inst.display_name || inst.name || null,
      phone_number: inst.phone_number || null,
      status: inst.status,
      state,
      type: web ? 'wa_web' : 'cloud_api',
      severity,
      quality_rating: web ? null : normQuality(st?.quality_rating),
      messaging_limit_tier: st?.messaging_limit_tier || null,
      number_status: st?.number_status || null,
      name_status: st?.name_status || null,
      throughput_level: st?.throughput_level || null,
      verified_name: st?.verified_name || null,
      flagged: !!st?.flagged,
      restriction: currentRestriction(st?.restriction),
      last_event: st?.last_event || null,
      last_event_at: st?.last_event_at || null,
      last_checked_at: st?.last_checked_at || null,
      last_error: st?.last_error || null,
      usage,
      web: webScore,
      warmup,
      history: ((eventsR.data || []) as any[]).filter(e => e.instance_id === inst.id).slice(0, 40),
    }
  }))

  return res.status(200).json({ access, numbers, alerts: alertsR.data || [], not_migrated: notMigrated, timezone: tz })
}
