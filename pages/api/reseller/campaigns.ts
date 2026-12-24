import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { canResume, resumeResellerCampaign, runResellerCampaign } from '@/lib/reseller-campaigns'
import { v4 as uuidv4 } from 'uuid'

// Reseller → referred customers WhatsApp campaigns.
//   GET                                   referrals count, connected numbers, campaign log
//   POST { instance_id, message, target, scheduled_at?, delay_seconds? }   create (sends the first batch now unless scheduled)
//   POST { action: 'continue', campaign_id }                              send the next batch (the open page calls this;
//                                                                          the cron /api/reseller/campaigns-run does it otherwise)
//   POST { action: 'resume', campaign_id }                                continue one that stopped while its number was offline
type DB = ReturnType<typeof supabaseAdmin>

/** Of `userIds`, those with an active (or trialing) subscription — the "active subscribers" audience. */
async function withActiveSubscription(db: DB, userIds: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (let i = 0; i < userIds.length; i += 500) {
    const chunk = userIds.slice(i, i + 500)
    const { data, error } = await db.from('subscriptions').select('user_id')
      .in('user_id', chunk).in('status', ['active', 'trialing'])
    if (error) throw new Error(`subscriptions lookup failed: ${error.message}`)
    for (const r of data || []) out.add(r.user_id as string)
  }
  return out
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data: referrals, error: refErr } = await db
      .from('reseller_referrals')
      .select('referred_user_id, status')
      .eq('reseller_id', user.userId)
    if (refErr) {
      console.error('[reseller/campaigns] referrals failed:', refErr.message)
      return res.status(500).json({ error: 'Could not load campaigns', code: 'load_failed' })
    }
    const referredIds = (referrals || []).map(r => r.referred_user_id)

    // Get reseller's own instances
    const { data: instances } = await db
      .from('whatsapp_instances')
      .select('id, display_name, phone_number, status, type, instance_type')
      .eq('user_id', user.userId)
      .eq('status', 'connected')

    // Past reseller campaigns (the recipient list is not sent back)
    const { data: campaigns, error: cErr } = await db
      .from('reseller_campaigns')
      .select('*')
      .eq('reseller_id', user.userId)
      .order('created_at', { ascending: false })
      .limit(50)
    if (cErr) {
      console.error('[reseller/campaigns] list failed:', cErr.message)
      return res.status(500).json({ error: 'Could not load campaigns', code: 'load_failed' })
    }

    let subscriberCount = 0
    try {
      subscriberCount = (await withActiveSubscription(db, referredIds)).size
    } catch (e) {
      console.error('[reseller/campaigns]', (e as Error).message)
    }

    return res.status(200).json({
      referrals: referredIds,
      referral_count: referredIds.length,
      active_referral_count: (referrals || []).filter(r => r.status === 'active').length,
      subscriber_count: subscriberCount,
      instances: instances || [],
      campaigns: (campaigns || []).map(({ target_user_ids: _ids, locked_until: _l, ...c }: Record<string, unknown>) => ({ ...c, can_resume: canResume(c as never) })),
    })
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  if (req.body?.action === 'continue' || req.body?.action === 'resume') {
    const id = req.body?.campaign_id
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid campaign', code: 'invalid_input' })
    const { data: own, error } = await db.from('reseller_campaigns').select('id, status, scheduled_at')
      .eq('id', id).eq('reseller_id', user.userId).maybeSingle()
    if (error) {
      console.error('[reseller/campaigns] lookup failed:', error.message)
      return res.status(500).json({ error: 'Could not continue the campaign', code: 'server_error' })
    }
    if (!own) return res.status(404).json({ error: 'Campaign not found', code: 'not_found' })
    if (req.body.action === 'resume') {
      const state = await resumeResellerCampaign(user.userId, id).catch(e => { console.error('[reseller/campaigns] resume failed:', e?.message); return 'server_error' as const })
      if (state === 'server_error') return res.status(500).json({ error: 'Could not continue the campaign', code: state })
      if (state !== 'ok') return res.status(409).json({ error: state === 'not_resumable' ? 'This campaign cannot be resumed' : 'Instance is not connected', code: state })
      own.status = 'sending'
    }
    const r = (own.status === 'sending' || own.status === 'scheduled') ? await runResellerCampaign(id) : null
    const { data: fresh } = await db.from('reseller_campaigns')
      .select('id, status, target_count, sent_count, failed_count, cursor, scheduled_at, completed_at, error')
      .eq('id', id).maybeSingle()
    return res.status(200).json({ campaign: fresh || r || own })
  }

  const { instance_id, message, target, scheduled_at, delay_seconds = 3 } = req.body || {}
  // target: 'all' | 'active' | specific user_ids[]

  if (typeof instance_id !== 'string' || typeof message !== 'string' || !instance_id || !message.trim()) {
    return res.status(400).json({ error: 'instance_id and message required', code: 'invalid_input' })
  }
  if (message.length > 4096) return res.status(400).json({ error: 'Message too long', code: 'input_too_long' })
  const delay = Math.min(Math.max(Number(delay_seconds) || 0, 1), 60)
  let scheduledAt: string | null = null
  if (scheduled_at) {
    const d = new Date(scheduled_at)
    if (Number.isNaN(d.getTime())) return res.status(400).json({ error: 'Invalid send time', code: 'invalid_scheduled_at' })
    if (d.getTime() > Date.now() + 30_000) scheduledAt = d.toISOString()
  }

  // Verify instance belongs to reseller
  const { data: instance } = await db
    .from('whatsapp_instances')
    .select('id, status')
    .eq('id', instance_id)
    .eq('user_id', user.userId)
    .maybeSingle()

  if (!instance) return res.status(404).json({ error: 'Instance not found', code: 'instance_not_found' })
  if (instance.status !== 'connected') return res.status(400).json({ error: 'Instance is not connected', code: 'instance_not_connected' })

  // Only the reseller's OWN, active referrals can ever be targeted.
  const { data: refs, error: refsErr } = await db
    .from('reseller_referrals')
    .select('referred_user_id')
    .eq('reseller_id', user.userId)
    .eq('status', 'active')
  if (refsErr) {
    console.error('[reseller/campaigns] referrals failed:', refsErr.message)
    return res.status(500).json({ error: 'Could not create the campaign', code: 'server_error' })
  }
  const ownReferrals = new Set((refs || []).map(r => r.referred_user_id as string))

  let targetUserIds: string[] = []
  if (target === 'all' || !target) {
    targetUserIds = Array.from(ownReferrals)
  } else if (target === 'active') {
    // Active subscribers only: referrals with an active / trialing subscription.
    try {
      const subs = await withActiveSubscription(db, Array.from(ownReferrals))
      targetUserIds = Array.from(ownReferrals).filter(id => subs.has(id))
    } catch (e) {
      console.error('[reseller/campaigns]', (e as Error).message)
      return res.status(500).json({ error: 'Could not create the campaign', code: 'server_error' })
    }
  } else if (Array.isArray(target)) {
    targetUserIds = Array.from(new Set(target.filter((id: unknown): id is string => typeof id === 'string' && ownReferrals.has(id))))
  }

  // Recipients with a WhatsApp number (active accounts only)
  const { data: users, error: usersErr } = targetUserIds.length
    ? await db.from('users').select('id, phone').in('id', targetUserIds).eq('is_active', true)
    : { data: [], error: null }
  if (usersErr) {
    console.error('[reseller/campaigns] recipients failed:', usersErr.message)
    return res.status(500).json({ error: 'Could not create the campaign', code: 'server_error' })
  }
  const recipients = (users || []).filter(u => u.phone).map(u => u.id as string)
  if (recipients.length === 0) return res.status(400).json({ error: 'No target users found', code: 'no_recipients' })

  const campaignId = uuidv4()
  const { error: insErr } = await db.from('reseller_campaigns').insert({
    id: campaignId,
    reseller_id: user.userId,
    instance_id,
    message,
    target_count: recipients.length,
    sent_count: 0,
    failed_count: 0,
    cursor: 0,
    delay_seconds: delay,
    target_user_ids: recipients,
    status: scheduledAt ? 'scheduled' : 'sending',
    scheduled_at: scheduledAt,
    created_at: new Date().toISOString(),
  })
  if (insErr) {
    console.error('[reseller/campaigns] insert failed:', insErr.message)
    if (isMissingDbObject(insErr)) {
      return res.status(503).json({ error: 'Reseller campaigns need database migration 043. Ask the platform admin to apply it.', code: 'migration_required' })
    }
    return res.status(500).json({ error: 'Could not create the campaign', code: 'server_error' })
  }

  // First batch right away (the page keeps calling action=continue; the cron
  // finishes it otherwise). Scheduled campaigns are started by the cron.
  const state = scheduledAt ? null : await runResellerCampaign(campaignId)

  return res.status(201).json({
    campaign_id: campaignId,
    target_count: recipients.length,
    status: state?.status || (scheduledAt ? 'scheduled' : 'sending'),
    sent_count: state?.sent_count || 0,
    failed_count: state?.failed_count || 0,
  })
}
