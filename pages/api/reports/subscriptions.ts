import type { NextApiRequest, NextApiResponse } from 'next'
import { memberCan } from '@/lib/auth'
import { allow, check, requirePerson, sendError, type Ctx } from '@/lib/reports/server'
import { safeTz } from '@/lib/reports/core/dates'

const CHANNELS = ['in_app', 'push', 'email', 'whatsapp'] as const
const DEFAULTS = {
  weekly: { enabled: false, channels: ['in_app', 'email'], day_of_week: 1, hour: 8 },
  brief: { enabled: false, channels: ['in_app', 'push'], day_of_week: 1, hour: 8 },
}
type Kind = keyof typeof DEFAULTS

/** Weekly report: the owner and members who can open the reports section. Brief: anyone. */
const mayWeekly = (ctx: Ctx) => ctx.role === 'owner' || memberCan(ctx.user, 'reports', 'GET')

/**
 * GET /api/reports/subscriptions   my weekly report and morning brief opt-ins
 * PUT /api/reports/subscriptions   { kind: weekly|brief, enabled, channels[], day_of_week?, hour, timezone?, language?, phone? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PUT'])) return
  const ctx = await requirePerson(req, res, null)
  if (!ctx) return
  try {
    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      const kind = b.kind === 'weekly' || b.kind === 'brief' ? (b.kind as Kind) : null
      if (!kind) return res.status(400).json({ error: 'Invalid subscription', code: 'invalid_kind' })
      if (!(kind === 'weekly' ? ctx.access.weekly : ctx.access.brief)) {
        return res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: kind === 'weekly' ? 'allow_weekly_report' : 'allow_morning_brief', upgrade_required: true })
      }
      if (kind === 'weekly' && !mayWeekly(ctx)) return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
      const channels = Array.from(new Set((Array.isArray(b.channels) ? b.channels : []).filter((c): c is string => (CHANNELS as readonly string[]).includes(String(c)))))
      if (kind === 'brief' && channels.includes('email')) channels.splice(channels.indexOf('email'), 1)
      const hour = Number(b.hour), dow = Number(b.day_of_week ?? 1)
      if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(dow) || dow < 0 || dow > 6) return res.status(400).json({ error: 'Invalid subscription', code: 'invalid_time' })
      const phone = typeof b.phone === 'string' ? b.phone.replace(/[^0-9]/g, '') : ''
      if (channels.includes('whatsapp') && (phone.length < 7 || phone.length > 15)) return res.status(400).json({ error: 'Enter your WhatsApp number', code: 'invalid_phone' })
      const tz = typeof b.timezone === 'string' && b.timezone ? safeTz(b.timezone) : null
      const language = ['en', 'ar', 'fr', 'tr'].includes(String(b.language)) ? String(b.language) : null
      const row = check(await ctx.db.from('report_subscriptions').upsert({
        user_id: ctx.ownerId, member_id: ctx.personId, kind, enabled: b.enabled === true, channels: channels.length ? channels : ['in_app'],
        day_of_week: dow, hour, timezone: tz, language, phone: phone || null, updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,member_id,kind' }).select('*').single())
      return res.status(200).json({ subscription: row })
    }
    const rows = check(await ctx.db.from('report_subscriptions').select('*').eq('user_id', ctx.ownerId).eq('member_id', ctx.personId)) as { kind: Kind }[]
    const { data: me } = await ctx.db.from('users').select('phone, language, timezone, email').eq('id', ctx.personId).maybeSingle()
    const get = (k: Kind) => rows.find(r => r.kind === k) || { kind: k, ...DEFAULTS[k], timezone: null, language: null, phone: null, last_sent_at: null, last_error: null }
    return res.status(200).json({
      weekly: get('weekly'), brief: get('brief'),
      access: { weekly: ctx.access.weekly && mayWeekly(ctx), brief: ctx.access.brief },
      plan: { weekly: ctx.access.weekly, brief: ctx.access.brief },
      profile: { phone: (me?.phone || '').replace(/[^0-9]/g, '') || null, language: me?.language || null, timezone: me?.timezone || null, email: me?.email || null },
      role: ctx.role,
    })
  } catch (e) { return sendError(res, e) }
}
