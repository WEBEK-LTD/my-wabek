import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
  const weekStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

  const [
    { count: totalUsers },
    { count: activeUsers },
    { count: newUsersThisMonth },
    { count: totalMessages },
    { count: messagesThisMonth },
    { count: totalContacts },
    { count: activeSubs },
    { count: totalCampaigns },
    { count: totalChatbots },
    { count: totalInstances },
    { count: connectedInstances },
    { data: logs },
    { data: plans },
    { data: revenueData },
    { data: dailySignups },
  ] = await Promise.all([
    db.from('users').select('id', { count: 'exact', head: true }),
    db.from('users').select('id', { count: 'exact', head: true }).eq('is_active', true),
    db.from('users').select('id', { count: 'exact', head: true }).gte('created_at', monthStart),
    db.from('messages').select('id', { count: 'exact', head: true }),
    db.from('messages').select('id', { count: 'exact', head: true }).gte('created_at', monthStart),
    db.from('contacts').select('id', { count: 'exact', head: true }),
    // Paying subscriptions: billed by Stripe or Apple (admin-assigned plans have no billing id), incl. past_due.
    // Customers billed on a reseller's own Stripe account ('rs:' ids) pay the reseller, not the platform.
    db.from('subscriptions').select('id', { count: 'exact', head: true }).in('status', ['active', 'past_due']).not('stripe_subscription_id', 'is', null).not('stripe_subscription_id', 'like', 'rs:%'),
    db.from('campaigns').select('id', { count: 'exact', head: true }),
    db.from('chatbot_flows').select('id', { count: 'exact', head: true }),
    db.from('whatsapp_instances').select('id', { count: 'exact', head: true }),
    db.from('whatsapp_instances').select('id', { count: 'exact', head: true }).eq('status', 'connected'),
    db.from('system_logs').select('*').order('created_at', { ascending: false }).limit(50),
    db.from('plans').select('id, name, price_monthly, is_active'),
    db.from('subscriptions').select('status, billing_cycle, stripe_subscription_id, plans(price_monthly, price_yearly)').in('status', ['active', 'past_due', 'trialing']).not('stripe_subscription_id', 'is', null),
    db.from('users').select('created_at').gte('created_at', weekStart).order('created_at'),
  ])

  // Users per plan: all plan counts in parallel (head-only counts, no rows
  // pulled), plus a "Free / no plan" bucket (`none: true`, labelled by the UI)
  // for everyone without a plan or on a deleted plan.
  const planCounts = await Promise.all((plans || []).map(p =>
    db.from('users').select('id', { count: 'exact', head: true }).eq('plan_id', p.id).then(r => r.count || 0)))
  const planStats: { id: string | null; plan: string; count: number; none?: boolean }[] = (plans || [])
    .map((p, i) => ({ id: p.id as string | null, plan: p.name as string, count: planCounts[i], active: p.is_active }))
    .filter(p => p.active || p.count > 0)
    .map(({ active: _a, ...p }) => { void _a; return p })
    .sort((a, b) => b.count - a.count)
  const onPlans = planCounts.reduce((a, c) => a + c, 0)
  const noPlan = Math.max((totalUsers || 0) - onPlans, 0)
  if (noPlan > 0) planStats.push({ id: null, plan: 'Free / no plan', count: noPlan, none: true })

  // Recent activity: who did it (one lookup for all user ids).
  const logUserIds = Array.from(new Set((logs || []).map(l => l.user_id).filter((v): v is string => !!v)))
  const logUsers = new Map<string, { id: string; name: string | null; email: string }>()
  if (logUserIds.length) {
    const { data: us } = await db.from('users').select('id, name, email').in('id', logUserIds)
    for (const u of us || []) logUsers.set(u.id, u)
  }
  const recentLogs = (logs || []).map(l => ({ ...l, users: l.user_id ? logUsers.get(l.user_id) || null : null }))

  // MRR: paying subscriptions only (trials excluded); yearly plans count as price_yearly / 12.
  let mrr = 0
  let trialingSubs = 0
  let appleSubs = 0
  let googleSubs = 0
  for (const row of (revenueData || []) as { status: string; billing_cycle?: string | null; stripe_subscription_id?: string | null; plans?: { price_monthly?: number | string | null; price_yearly?: number | string | null } | null }[]) {
    if (row.status === 'trialing') { trialingSubs++; continue }
    if (String(row.stripe_subscription_id || '').startsWith('rs:')) continue // paid to a reseller's own Stripe
    if (String(row.stripe_subscription_id || '').startsWith('apple:')) appleSubs++
    if (String(row.stripe_subscription_id || '').startsWith('google:')) googleSubs++
    const monthly = Number(row.plans?.price_monthly || 0)
    const yearly = Number(row.plans?.price_yearly || 0)
    mrr += row.billing_cycle === 'yearly' && yearly > 0 ? yearly / 12 : monthly
  }
  mrr = Math.round(mrr * 100) / 100

  // Daily signups last 7 days
  const signupsByDay: Record<string, number> = {}
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000)
    signupsByDay[d.toISOString().split('T')[0]] = 0
  }
  for (const u of dailySignups || []) {
    const day = u.created_at.split('T')[0]
    if (day in signupsByDay) signupsByDay[day]++
  }

  return res.status(200).json({
    stats: {
      total_users: totalUsers || 0,
      active_users: activeUsers || 0,
      new_users_this_month: newUsersThisMonth || 0,
      total_messages: totalMessages || 0,
      messages_this_month: messagesThisMonth || 0,
      total_contacts: totalContacts || 0,
      active_subscriptions: activeSubs || 0,
      total_campaigns: totalCampaigns || 0,
      total_chatbots: totalChatbots || 0,
      total_instances: totalInstances || 0,
      connected_instances: connectedInstances || 0,
      mrr: mrr,
      trialing_subscriptions: trialingSubs,
      apple_subscriptions: appleSubs,
      google_subscriptions: googleSubs,
    },
    plan_distribution: planStats,
    daily_signups: Object.entries(signupsByDay).map(([date, count]) => ({ date, count })),
    recent_logs: recentLogs,
  })
}
