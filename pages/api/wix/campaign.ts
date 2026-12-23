import { NextApiRequest, NextApiResponse } from 'next'
import { v4 as uuidv4 } from 'uuid'
import { supabaseAdmin } from '@/lib/supabase'
import { requireWixCaller } from '@/lib/wix-auth'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { checkPlanLimit } from '@/lib/middleware'
import { campaignBlanks, openPlaceholdersError } from '@/lib/campaign-templates'
import type { CampaignContactFilter } from '@/lib/segments'
import { applyAccess, FULL_ACCESS, ownAudience, recordAccess } from '@/lib/governance/scope'

// POST { message, wa_instance_id } — "send to all my contacts" from the Wix
// app. It no longer sends in this request (that blocked a function for
// minutes and bypassed the campaign limits): it creates a normal campaign
// (all non-blocked, non-opted-out contacts, due now) that the campaign
// scheduler sends with the regular runner — throughput limits, message plan
// limits, opt-outs, templates on the Cloud API, delivery tracking, and the
// campaign shows up in the dashboard. The monthly campaign limit applies.
//
// Response: { success, campaign_id, queued, sent: 0, failed: 0 }
// (sent/failed kept for older callers; progress is on the campaign).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  // The account comes from a verified Wix instance or the WABEK session — never the body.
  // Dashboard team members need edit rights on Campaigns.
  const caller = await requireWixCaller(req, res, 'campaigns', 'POST')
  if (!caller) return
  const userId = caller.userId

  const { message, wa_instance_id } = req.body || {}
  if (!message || typeof message !== 'string' || !message.trim()) return res.status(400).json({ error: 'Missing params' })
  if (message.length > 4096) return res.status(400).json({ error: 'Message too long' })
  if (!wa_instance_id || typeof wa_instance_id !== 'string') return res.status(400).json({ error: 'Missing params' })

  const db = supabaseAdmin()

  // WhatsApp instance (must be the caller's)
  const { data: inst } = await db.from('whatsapp_instances')
    .select('id, status')
    .eq('id', wa_instance_id).eq('user_id', userId).maybeSingle()
  if (!inst || inst.status !== 'connected') return res.status(400).json({ error: 'WhatsApp not connected' })
  if (caller.session && !(await memberMayUseInstance(db, caller.session, inst.id))) return res.status(403).json({ error: 'You do not have access to this number', code: 'instance_forbidden' })

  const { allowed, limit } = await checkPlanLimit(userId, 'campaigns')
  if (!allowed) {
    return res.status(403).json({
      error: limit === 0
        ? 'Campaigns are not available on your current plan. Please upgrade to create campaigns.'
        : `You've reached your monthly campaign limit (${limit}). Please upgrade your plan to create more.`,
      code: 'plan_limit',
      upgrade_required: true,
      limit,
    })
  }

  // The site itself writes to everybody; a limited team member to their own customers.
  const access = caller.session ? await recordAccess(caller.session) : FULL_ACCESS
  const { count, error: cntErr } = await applyAccess(db.from('contacts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('is_blocked', false).eq('opted_out', false), access, 'contact')
  if (cntErr) {
    console.error('[wix campaign] contact count failed:', cntErr.message)
    return res.status(500).json({ error: 'Failed to create campaign' })
  }
  if (!count) return res.status(200).json({ success: true, sent: 0, failed: 0, queued: 0, msg: 'No contacts found' })

  // Store name for {{shop_name}}; {{customer_name}} is the runner's {{name}}.
  let shop = 'Our Store'
  if (caller.wixInstanceId) {
    const { data: install } = await db.from('wix_installations').select('site_name').eq('wix_instance_id', caller.wixInstanceId).maybeSingle()
    if (install?.site_name) shop = String(install.site_name).slice(0, 100)
  }
  const text = message.replace(/\{\{\s*customer_name\s*\}\}/g, '{{name}}').replace(/\{\{\s*shop_name\s*\}\}/g, shop)
  const open = await campaignBlanks(db, userId, { message: text }, true)
  if (open.length) return res.status(400).json(openPlaceholdersError(open))

  const now = new Date().toISOString()
  const campaignId = uuidv4()
  const { error } = await db.from('campaigns').insert({
    id: campaignId,
    user_id: userId,
    instance_id: inst.id,
    name: `Wix · ${now.slice(0, 16).replace('T', ' ')}`,
    message: text,
    media_url: null,
    contact_filter: ownAudience<CampaignContactFilter>(access, { all: true }),
    delay_seconds: 3,
    scheduled_at: now,          // due now: picked up by /api/campaigns/scheduler
    status: 'scheduled',
    total_contacts: count,
    sent_count: 0, delivered_count: 0, read_count: 0, failed_count: 0,
    meta: { source: 'wix', ...(caller.wixInstanceId ? { wix_instance_id: caller.wixInstanceId } : {}) },
  })
  if (error) {
    console.error('[wix campaign] create failed:', error.message)
    return res.status(500).json({ error: 'Failed to create campaign' })
  }

  return res.status(202).json({ success: true, campaign_id: campaignId, queued: count, sent: 0, failed: 0 })
}
