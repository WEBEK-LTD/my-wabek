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
    db.from('users').select('*', { count: 'exact', head: true }),
    db.from('users').select('*', { count: 'exact', head: true }).eq('is_active', true),
    db.from('users').select('*', { count: 'exact', head: true }).gte('created_at', monthStart),
    db.from('messages').select('*', { count: 'exact', head: true }),
    db.from('messages').select('*', { count: 'exact', head: true }).gte('created_at', monthStart),
    db.from('contacts').select('*', { count: 'exact', head: true }),
    // Paying subscriptions: billed by Stripe or Apple (admin-assigned plans have no billing id), incl. past_due.
    db.from('subscriptions').select('*', { count: 'exact', head: true }).in('status', ['active', 'past_due']).not('stripe_subscription_id', 'is', null),
    db.from('campaigns').select('*', { count: 'exact', head: true }),
    db.from('chatbot_flows').select('*', { count: 'exact', head: true }),
    db.from('whatsapp_instances').select('*', { count: 'exact', head: true }),
    db.from('whatsapp_instances').select('*', { count: 'exact', head: true }).eq('status', 'connected'),
    db.from('system_logs').select('*').order('created_at', { ascending: false }).limit(50),
    db.from('plans').select('id, name, price_monthly').eq('is_active', true),
    db.from('subscriptions').select('status, billing_cycle, stripe_subscription_id, plans(price_monthly, price_yearly)').in('status', ['active', 'past_due', 'trialing']).not('stripe_subscription_id', 'is', null),
    db.from('users').select('created_at').gte('created_at', weekStart).order('created_at'),
  ])

  // Users per plan
  const planStats = []
  for (const plan of plans || []) {
    const { count } = await db.from('users').select('*', { count: 'exact', head: true }).eq('plan_id', plan.id)
    planStats.push({ plan: plan.name, count: count || 0 })
  }

  // MRR: paying subscriptions only (trials excluded); yearly plans count as price_yearly / 12.
  let mrr = 0
  let trialingSubs = 0
  let appleSubs = 0
  for (const row of (revenueData || []) as { status: string; billing_cycle?: string | null; stripe_subscription_id?: string | null; plans?: { price_monthly?: number | string | null; price_yearly?: number | string | null } | null }[]) {
    if (row.status === 'trialing') { trialingSubs++; continue }
    if (String(row.stripe_subscription_id || '').startsWith('apple:')) appleSubs++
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
    },
    plan_distribution: planStats,
    daily_signups: Object.entries(signupsByDay).map(([date, count]) => ({ date, count })),
    recent_logs: logs || [],
  })
}
