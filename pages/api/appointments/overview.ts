import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { googleConfig } from '@/lib/appointments/google'
import { dateKeyIn, addDays, riskLevel, wallToUtc } from '@/lib/appointments/core'
import { paymentsConfigured } from '@/lib/appointments/payments'
import { bookUrl, check, loadSettings, NotMigrated, planAccess, publicSettings, sendError } from '@/lib/appointments/server'
import { applyAccess, applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

// GET /api/appointments/overview — plan access, settings, setup checklist and
// today's numbers for the scheduling pages. Answers even when the plan does
// not include scheduling (the page shows the upgrade screen).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'appointments')
  if (!user) return
  try {
    const access = await planAccess(user.userId)
    const db = supabaseAdmin()
    let settings
    try {
      settings = await loadSettings(db, user.userId)
    } catch (e) {
      if (e instanceof NotMigrated) return res.status(200).json({ access, migrated: false })
      throw e
    }
    const uid = user.userId
    const seen = await recordAccess(user)
    const tz = settings.timezone
    const today = dateKeyIn(Date.now(), tz)
    const dayStart = new Date(wallToUtc(today, 0, tz)).toISOString()
    const dayEnd = new Date(wallToUtc(addDays(today, 1), 0, tz)).toISOString()
    const weekEnd = new Date(wallToUtc(addDays(today, 7), 0, tz)).toISOString()
    const [services, staff, todayRows, week, waiting, instances] = await Promise.all([
      db.from('appointment_services').select('id', { count: 'exact', head: true }).eq('user_id', uid).eq('is_active', true),
      db.from('appointment_staff').select('id', { count: 'exact', head: true }).eq('user_id', uid).eq('is_active', true),
      applyAccess(db.from('appointments').select('status, risk_score').eq('user_id', uid).gte('starts_at', dayStart).lt('starts_at', dayEnd), seen, 'appointment'),
      applyAccess(db.from('appointments').select('id', { count: 'exact', head: true }).eq('user_id', uid).in('status', ['pending', 'confirmed', 'pending_payment']).gte('starts_at', new Date().toISOString()).lt('starts_at', weekEnd), seen, 'appointment'),
      applyContactAccess(db.from('appointment_waitlist').select(innerContact('id', seen), { count: 'exact', head: true }).eq('user_id', uid).in('status', ['waiting', 'offered']), seen),
      db.from('whatsapp_instances').select('id, display_name, phone_number, instance_type, status').eq('user_id', uid).order('created_at'),
    ])
    check(todayRows)
    const rows = (todayRows.data || []) as { status: string; risk_score: number }[]
    const active = rows.filter(r => r.status !== 'cancelled')
    return res.status(200).json({
      access, migrated: true,
      settings: { ...publicSettings(settings), payments_ready: await paymentsConfigured(db, uid, settings) },
      booking_url: settings.slug ? bookUrl(settings) : null,
      google_available: !!(await googleConfig()),
      instances: instances.data || [],
      setup: { services: services.count || 0, staff: staff.count || 0, has_number: (instances.data || []).some(i => ['connected', 'active', 'open', 'ready'].includes(String(i.status))) },
      stats: {
        today: active.length,
        today_pending: active.filter(r => r.status === 'pending' || r.status === 'pending_payment').length,
        today_high_risk: active.filter(r => riskLevel(r.risk_score || 0, settings.no_show_threshold) === 'high' && ['pending', 'confirmed', 'pending_payment'].includes(r.status)).length,
        week: week.count || 0,
        waitlist: waiting.count || 0,
      },
    })
  } catch (e) {
    return sendError(res, e)
  }
}
