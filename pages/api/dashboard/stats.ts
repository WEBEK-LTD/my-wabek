import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth, JWTPayload } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanFeature } from '@/lib/middleware'
import { effectivePermissions, levelAllows } from '@/lib/team-permissions'
import { isMissingDbObject } from '@/lib/db-compat'
import { TYPED_REPLY } from '@/lib/ai-review-core'
import { dayKeyInTz, dayStartInTz, monthStartInTz, monthToDateWindows, validTimeZone } from '@/lib/tz-dates'
import { applyAccess, branchContact, recordAccess } from '@/lib/governance/scope'
import { getAllowedInstances } from '@/lib/inbox-access'

/**
 * GET /api/dashboard/stats?range=7|14|30[&scope=analytics]
 *
 * Usage counters (home, billing, campaign builder) plus the analytics
 * figures. All day / month boundaries are in the user's time zone
 * (users.timezone, default UTC).
 *  - `sent_this_month` / `sent_last_month` keep their meaning (every outbound
 *    message: the usage the home and billing pages show);
 *    `messages_used_this_month` adds API OTP codes (what the plan limit
 *    counts). The analytics figures (range_*, rates, chart) never count
 *    failed messages as sent.
 *  - month over month compares the SAME elapsed part of last month.
 *  - `range` (7/14/30 days, default 30) drives the headline figures
 *    (range_*, status_breakdown, delivery_rate, read_rate).
 * Contacts and open conversations are those the person sees in their lists. A
 * member limited to some numbers (`limited: true`) gets the figures of those
 * numbers; only `messages_used_this_month` stays that of the account, because
 * the plan's limit is.
 * Analytics figures need the analytics permission (team members); with
 * `scope=analytics` (the Analytics page) the caller also needs a plan with
 * analytics — otherwise 403.
 */
const RANGES = [7, 14, 30]
const NONE = '00000000-0000-0000-0000-000000000000'

function canViewAnalytics(user: JWTPayload): boolean {
  if (!user.actualUserId || user.memberRole === 'admin') return true
  const perms = user.memberPermissions || effectivePermissions(user.memberRole || 'viewer', null)
  return levelAllows(perms.analytics, 'view')
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const uid = user.userId

  const analyticsAllowed = canViewAnalytics(user)
  if (req.query.scope === 'analytics') {
    if (!analyticsAllowed) {
      return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden', role: user.memberRole || 'viewer' })
    }
    if (!(await checkPlanFeature(uid, 'allow_analytics'))) {
      return res.status(403).json({ error: 'Analytics is not available on your current plan', code: 'plan_feature', feature: 'allow_analytics', upgrade_required: true })
    }
  }

  const rangeDays = RANGES.includes(Number(req.query.range)) ? Number(req.query.range) : 30
  const { data: tzRow } = await db.from('users').select('timezone').eq('id', uid).maybeSingle()
  const tzRaw = (tzRow as { timezone?: string | null } | null)?.timezone
  const tz = validTimeZone(tzRaw) ? tzRaw : 'UTC'

  const now = new Date()
  const nowIso = now.toISOString()
  const { start: monthStartD, prevStart: prevMonthStartD, prevEnd: prevSamePeriodEndD } = monthToDateWindows(now, tz)
  const monthStart = monthStartD.toISOString()
  const prevMonthStart = prevMonthStartD.toISOString()
  const prevSamePeriodEnd = prevSamePeriodEndD.toISOString()
  const rangeStart = dayStartInTz(now, tz, rangeDays - 1).toISOString()
  const prevRangeStart = dayStartInTz(now, tz, 2 * rangeDays - 1).toISOString()
  const chartStart = dayStartInTz(now, tz, 29).toISOString()

  let numbers: string[] | null
  try {
    numbers = await getAllowedInstances(db, user.actualUserId || uid, uid)
  } catch (e) {
    console.error('[dashboard] numbers of the member:', (e as Error).message)
    return res.status(500).json({ error: 'Could not load the figures', code: 'load_failed' })
  }
  const own = numbers?.length ? numbers : [NONE]
  const allMessages = () => db.from('messages').select('id', { count: 'exact', head: true }).eq('user_id', uid)
  const messages = () => { const q = allMessages(); return numbers ? q.in('instance_id', own) : q }
  const campaigns = <Q extends { or(f: string): Q }>(q: Q): Q => (numbers ? q.or(`instance_id.is.null,instance_id.in.(${own.join(',')})`) : q)
  const conversations = () => {
    const q = applyAccess(db.from('conversation_assignments').select(branchContact('id', access), { count: 'exact', head: true }).eq('owner_id', uid).eq('status', 'open'), access, 'conversation')
    return numbers ? q.in('instance_id', own) : q
  }
  const instanceRows = () => {
    const q = db.from('whatsapp_instances').select('id, display_name, phone_number, status, type, instance_type').eq('user_id', uid)
    return numbers ? q.in('id', own) : q
  }

  const out = () => messages().eq('direction', 'outbound')
  const sentOk = () => out().or('status.is.null,status.neq.failed')
  const access = await recordAccess(user)
  const contacts = () => applyAccess(db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', uid), access, 'contact')

  const [
    { count: totalMessagesRaw },
    { count: sentThisMonthRaw },
    { count: sentOkThisMonthRaw },
    otpThisMonth,
    { count: sentLastMonthRaw },
    { count: sentLastMonthSameRaw },
    { count: totalContactsRaw },
    { count: newContactsThisMonthRaw },
    { count: activeCampaignsRaw },
    { count: scheduledCampaignsRaw },
    { count: activeChattbotsRaw },
    { count: openConversationsRaw },
    { data: instances },
    { count: inboundMonthRaw },
    { count: aiRepliesRaw },
    activeAutomationsRes,
    accountSentRes,
  ] = await Promise.all([
    messages(),
    out().gte('created_at', monthStart),
    sentOk().gte('created_at', monthStart),
    db.from('otp_codes').select('id', { count: 'exact', head: true }).eq('user_id', uid).gte('created_at', monthStart),
    out().gte('created_at', prevMonthStart).lt('created_at', monthStart),
    out().gte('created_at', prevMonthStart).lt('created_at', prevSamePeriodEnd),
    contacts(),
    contacts().gte('created_at', monthStart),
    // Sending now: running, or scheduled and already due (queued) — not future schedules.
    campaigns(db.from('campaigns').select('id', { count: 'exact', head: true }).eq('user_id', uid))
      .or(`status.eq.running,and(status.eq.scheduled,scheduled_at.lte."${nowIso}")`),
    campaigns(db.from('campaigns').select('id', { count: 'exact', head: true }).eq('user_id', uid)).eq('status', 'scheduled').gt('scheduled_at', nowIso),
    db.from('chatbot_flows').select('id', { count: 'exact', head: true }).eq('user_id', uid).eq('is_active', true),
    conversations(),
    instanceRows(),
    messages().eq('direction', 'inbound').gte('created_at', monthStart),
    // AI replies are stored with meta.source = 'ai_assistant' (legacy rows: type 'ai_reply').
    out().or('type.eq.ai_reply,meta->>source.eq.ai_assistant').gte('created_at', monthStart),
    db.from('automation_flows').select('id', { count: 'exact', head: true }).eq('user_id', uid).eq('is_active', true),
    numbers ? allMessages().eq('direction', 'outbound').gte('created_at', monthStart) : null,
  ])

  const sentThisMonth = sentThisMonthRaw || 0
  const sentLastMonthSame = sentLastMonthSameRaw || 0
  const activeChatbots = activeChattbotsRaw || 0
  const activeAutomations = activeAutomationsRes.error ? 0 : (activeAutomationsRes.count || 0)
  // Same elapsed part of the month on both sides.
  const momGrowth = sentLastMonthSame > 0 ? Math.round(((sentThisMonth - sentLastMonthSame) / sentLastMonthSame) * 100) : 0

  const base = {
    total_messages: totalMessagesRaw || 0,
    sent_this_month: sentThisMonth,
    messages_used_this_month: (accountSentRes ? accountSentRes.count || 0 : sentThisMonth) + (otpThisMonth.error ? 0 : (otpThisMonth.count || 0)),
    // Outbound this month that did not fail.
    sent_ok_this_month: sentOkThisMonthRaw || 0,
    sent_last_month: sentLastMonthRaw || 0,
    sent_last_month_same_period: sentLastMonthSame,
    mom_growth: momGrowth,
    total_contacts: totalContactsRaw || 0,
    new_contacts_this_month: newContactsThisMonthRaw || 0,
    active_campaigns: activeCampaignsRaw || 0,
    scheduled_campaigns: scheduledCampaignsRaw || 0,
    active_chatbots: activeChatbots,
    active_automations: activeAutomations,
    // Active chatbot + automation flows.
    active_flows: activeChatbots + activeAutomations,
    open_conversations: openConversationsRaw || 0,
    ai_replies_this_month: aiRepliesRaw || 0,
    inbound_this_month: inboundMonthRaw || 0,
  }

  const emptyBreakdown = { sent: 0, delivered: 0, read: 0, failed: 0 }
  if (!analyticsAllowed) {
    // Team member without the analytics permission: usage counters only.
    return res.status(200).json({
      restricted: true, limited: !!numbers, timezone: tz, range_days: rangeDays,
      stats: {
        ...base, link_clicks_total: 0, delivery_rate: 0, read_rate: 0, ai_replies_30d: 0, team_replies_30d: 0,
        range_sent: 0, range_prev_sent: 0, range_growth: 0, range_delivered: 0, range_read: 0, range_failed: 0, range_inbound: 0,
      },
      replies_30d: { ai: 0, team: 0 }, status_breakdown: emptyBreakdown, daily_chart: [], recent_campaigns: [],
      chatbot_stats: [], top_links: [], instances: instances || [], ai_replies_this_month: base.ai_replies_this_month,
    })
  }

  const [
    { count: rangeSentRaw },
    { count: rangePrevSentRaw },
    { count: sbSent },
    { count: sbDelivered },
    { count: sbRead },
    { count: sbFailed },
    { count: rangeInboundRaw },
    clicksRes,
    { data: recentCampaigns },
    { data: chatbotStats },
    { data: topLinks },
    dailyAgg,
    aiReplies30Res,
    teamReplies30Res,
  ] = await Promise.all([
    sentOk().gte('created_at', rangeStart),
    sentOk().gte('created_at', prevRangeStart).lt('created_at', rangeStart),
    out().in('status', ['sent', 'pending']).gte('created_at', rangeStart),
    out().eq('status', 'delivered').gte('created_at', rangeStart),
    out().eq('status', 'read').gte('created_at', rangeStart),
    out().eq('status', 'failed').gte('created_at', rangeStart),
    messages().eq('direction', 'inbound').gte('created_at', rangeStart),
    db.rpc('tracked_links_click_total', { p_user: uid }),
    campaigns(db.from('campaigns').select('id, name, sent_count, delivered_count, read_count, failed_count, total_contacts, status, created_at, meta').eq('user_id', uid)).order('created_at', { ascending: false }).limit(8),
    db.from('chatbot_flows').select('name, trigger_count, is_active').eq('user_id', uid).order('trigger_count', { ascending: false }).limit(5),
    db.from('tracked_links').select('short_code, original_url, click_count').eq('user_id', uid).order('click_count', { ascending: false }).limit(5),
    // Last 30 days chart — grouped by day in the user's time zone (migration 041)
    numbers
      ? db.rpc('dashboard_daily_numbers_tz', { p_user: uid, p_since: chartStart, p_tz: tz, p_numbers: own })
      : db.rpc('dashboard_daily_messages_tz', { p_user: uid, p_since: chartStart, p_tz: tz }),
    // Replies in the same 30 days: AI assistant vs the team (head counts only).
    out().eq('meta->>source', 'ai_assistant').gte('created_at', chartStart),
    out().not('meta->>sent_by', 'is', null).or(TYPED_REPLY).gte('created_at', chartStart),
  ])

  // Link clicks: SQL sum (041); before that, page through the links.
  let totalClicks = 0
  if (!clicksRes.error) {
    totalClicks = Number(clicksRes.data) || 0
  } else {
    for (let from = 0; from < 50_000; from += 1000) {
      const { data: rows, error } = await db.from('tracked_links').select('click_count').eq('user_id', uid).order('id').range(from, from + 999)
      if (error) break
      totalClicks += (rows || []).reduce((sum, l) => sum + (Number(l.click_count) || 0), 0)
      if (!rows || rows.length < 1000) break
    }
  }

  // Daily chart (30 days, user's time zone)
  type Day = { sent: number; delivered: number; received: number; failed: number }
  const dayMap: Record<string, Day> = {}
  for (let i = 29; i >= 0; i--) dayMap[dayKeyInTz(dayStartInTz(now, tz, i), tz)] = { sent: 0, delivered: 0, received: 0, failed: 0 }
  let chartOk = false
  if (!dailyAgg.error) {
    chartOk = true
    for (const row of (dailyAgg.data || []) as Array<{ day: string; sent: number; delivered: number; received: number; failed: number }>) {
      const day = String(row.day).slice(0, 10)
      if (dayMap[day]) dayMap[day] = { sent: Number(row.sent) || 0, delivered: Number(row.delivered) || 0, received: Number(row.received) || 0, failed: Number(row.failed) || 0 }
    }
  } else if (!numbers && isMissingDbObject(dailyAgg.error) && tz === 'UTC') {
    // Before 041: 026's UTC aggregate (its "sent" includes failed messages).
    const old = await db.rpc('dashboard_daily_messages', { p_user: uid, p_since: chartStart })
    if (!old.error) {
      chartOk = true
      for (const row of (old.data || []) as Array<{ day: string; sent: number; delivered: number; received: number }>) {
        const day = String(row.day).slice(0, 10)
        if (dayMap[day]) dayMap[day] = { sent: Number(row.sent) || 0, delivered: Number(row.delivered) || 0, received: Number(row.received) || 0, failed: 0 }
      }
    }
  }
  if (!chartOk) {
    // Bounded fallback, grouped here in the user's time zone
    let daily = db.from('messages').select('created_at, status, direction').eq('user_id', uid)
    if (numbers) daily = daily.in('instance_id', own)
    const { data: dailyMessages } = await daily.gte('created_at', chartStart).order('created_at', { ascending: false }).limit(5000)
    for (const msg of dailyMessages || []) {
      if (!msg.created_at) continue
      const d = dayMap[dayKeyInTz(msg.created_at, tz)]
      if (!d) continue
      if (msg.direction === 'outbound') {
        if (msg.status === 'failed') d.failed++
        else d.sent++
        if (msg.status === 'delivered' || msg.status === 'read') d.delivered++
      } else {
        d.received++
      }
    }
  }
  const chart = Object.entries(dayMap).map(([date, v]) => ({ date, ...v }))

  const sb = { sent: sbSent || 0, delivered: sbDelivered || 0, read: sbRead || 0, failed: sbFailed || 0 }
  const rangeSent = rangeSentRaw || 0
  const rangePrevSent = rangePrevSentRaw || 0
  const rangeDelivered = sb.delivered + sb.read // a read message was delivered
  const aiReplies30 = aiReplies30Res.error ? 0 : (aiReplies30Res.count || 0)
  const teamReplies30 = teamReplies30Res.error ? 0 : (teamReplies30Res.count || 0)
  const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

  return res.status(200).json({
    limited: !!numbers,
    timezone: tz,
    range_days: rangeDays,
    month_start: monthStart,
    stats: {
      ...base,
      link_clicks_total: totalClicks,
      // Headline rates for the selected range; denominator = sent (failed excluded).
      delivery_rate: pctOf(rangeDelivered, rangeSent),
      read_rate: pctOf(sb.read, rangeSent),
      range_sent: rangeSent,
      range_prev_sent: rangePrevSent,
      range_growth: rangePrevSent > 0 ? Math.round(((rangeSent - rangePrevSent) / rangePrevSent) * 100) : 0,
      range_delivered: rangeDelivered,
      range_read: sb.read,
      range_failed: sb.failed,
      range_inbound: rangeInboundRaw || 0,
      ai_replies_30d: aiReplies30,
      team_replies_30d: teamReplies30,
    },
    replies_30d: { ai: aiReplies30, team: teamReplies30 },
    status_breakdown: sb,
    daily_chart: chart,
    recent_campaigns: recentCampaigns || [],
    chatbot_stats: chatbotStats || [],
    top_links: topLinks || [],
    instances: instances || [],
    ai_replies_this_month: base.ai_replies_this_month,
  })
}
