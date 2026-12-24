import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { verifyWixWebhook, parseMaybeJson, reactivateWixInstallation } from '@/lib/wix-auth'
import { readRawBody } from '@/lib/raw-body'
import { planByCode } from '@/lib/plan-codes'
import { endWixPlan, planCameFromWix, planSourceKey, wixPlan } from '@/lib/wix-plan'

type DB = ReturnType<typeof supabaseAdmin>

export const config = { api: { bodyParser: false } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  let rawBody: string
  try {
    rawBody = (await readRawBody(req, 1024 * 1024)).toString('utf8')
  } catch {
    return res.status(413).json({ error: 'Payload too large' })
  }
  if (!rawBody) return res.status(400).json({ error: 'Empty body' })

  // Billing events change plans: only a JWT signed by Wix (RS256, WIX_PUBLIC_KEY) is accepted
  let root: Record<string, any> | null
  try {
    root = await verifyWixWebhook(rawBody) as Record<string, any> | null
  } catch (e) {
    // Fail closed on purpose: an unsigned billing event could grant a free
    // plan. 503 makes Wix retry the delivery once WIX_PUBLIC_KEY is set.
    console.error('[Wix Billing] WIX_PUBLIC_KEY missing/invalid — rejecting (Wix will retry):', (e as Error).message)
    return res.status(503).json({ error: 'Wix billing webhook not configured', code: 'wix_not_configured' })
  }
  if (!root) {
    console.error('[Wix Billing] invalid signature — rejected')
    return res.status(401).json({ error: 'Invalid signature' })
  }

  // Process first (DB only, fast), then answer. A plan that could not be written must not
  // be lost: Wix sends the event again after an error.
  try {
    await processBillingEvent(req, root)
  } catch (err) {
    console.error('[Wix Billing] error:', (err as Error)?.message || err)
    return res.status(500).json({ error: 'Could not process the event' })
  }
  return res.status(200).json({ received: true })
}

async function processBillingEvent(req: NextApiRequest, root: Record<string, any>): Promise<void> {
  // Two-level payload: root JWT → data (JSON string) → data (JSON string)
  let payload: Record<string, unknown> = { ...root }
  const d1 = parseMaybeJson(root.data)
  if (d1) {
    payload = { ...payload, ...d1 }
    const d2 = parseMaybeJson(d1.data)
    if (d2) payload = { ...payload, ...d2 }
  }

  const event = String(req.query.event || (payload as any).eventType || '').replace(/^wix\.app_market\.v1\.app_/, '').replace(/^wix\.iam\.v1\./, '')

  const instanceId      = String(payload.instanceId || payload.appInstanceId || payload.metaSiteId || payload.siteId || '')
  const vendorProductId = String(payload.vendorProductId || payload.packageName || payload.planId || '')
  console.log('[Wix Billing] event:', event, 'instanceId:', instanceId, 'vendorProductId:', vendorProductId)

  if (!instanceId) return

  const db = supabaseAdmin()

  // Find WABEK user by Wix instance
  const { data: links, error: unread } = await db.from('wix_user_links').select('user_id').eq('wix_instance_id', instanceId)
    .order('connected_at', { ascending: true }).limit(1)
  if (unread) throw unread
  const link = links?.[0]

  if (event === 'app_removed') {
    await handleAppRemoved(db, instanceId, link?.user_id || null)
    return
  }

  if (!link?.user_id) return

  const userId = link.user_id

  if (event === 'plan_purchased' || event === 'plan_upgraded') {
    // Find matching WABEK plan
    const plan = await wixPlan(db, vendorProductId)

    if (plan) {
      // Assign plan to user
      const expiresAt = new Date()
      expiresAt.setFullYear(expiresAt.getFullYear() + 1) // default 1 year

      const { error } = await db.from('users').update({
        plan_id:         plan.id,
        plan_expires_at: expiresAt.toISOString(),
        updated_at:      new Date().toISOString(),
      }).eq('id', userId)
      if (error) throw error

      // Remember that this plan came from Wix billing for this instance
      // (app_removed ends it only then).
      await db.from('system_settings').upsert({
        key:        planSourceKey(userId),
        value:      { instanceId, planId: plan.id, planName: plan.name, vendorProductId, at: new Date().toISOString() },
        updated_at: new Date().toISOString(),
      }, { onConflict: 'key' })

      console.log(`[Wix Billing] Upgraded user ${userId} to plan ${plan.name}`)
    }

    // Log billing event
    await db.from('system_settings').upsert({
      key:        `wix_billing_${instanceId}_${Date.now()}`,
      value:      { event, instanceId, vendorProductId, userId, timestamp: new Date().toISOString() },
      updated_at: new Date().toISOString(),
    }, { onConflict: 'key' })

  } else if (event === 'plan_expired' || event === 'plan_cancelled') {
    // Only a plan that was bought on Wix for this site ends with it.
    if (await planCameFromWix(db, userId, instanceId)) await endWixPlan(db, userId)
    else console.log(`[Wix Billing] ${event}: the plan of user ${userId} was not bought on Wix — kept`)
  } else if (event === 'app_installed') {
    // Reinstall after a removal: notifications on again
    await reactivateWixInstallation(instanceId)

    // An account without a plan starts on Free; any other plan stays, whoever sold it.
    const freePlan = await planByCode(db, 'free')
    if (freePlan) {
      await db.from('users').update({ plan_id: freePlan.id, updated_at: new Date().toISOString() })
        .eq('id', userId).is('plan_id', null)
    }
  } else {
    console.log('[Wix Billing] unsupported event — ignored:', event || '(none)')
  }
}

/**
 * App Removed: mark the installation removed (the order webhook then ignores
 * this site), drop its Wix tokens and, if the merchant's WABEK plan came
 * from Wix billing for this instance, end it like plan_cancelled.
 * Idempotent: a repeated delivery finds nothing left to change.
 *
 * The wix_user_links row is kept on purpose: on reinstall the store comes
 * back to the same WABEK account (with its texts and settings) instead of
 * auto-connect creating a fresh one.
 */
async function handleAppRemoved(db: DB, instanceId: string, userId: string | null): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await db.from('wix_installations')
    .update({ status: 'removed', removed_at: now, access_token: null, refresh_token: null, updated_at: now })
    .eq('wix_instance_id', instanceId)
    .or('status.is.null,status.neq.removed')
  if (error) {
    console.error('[Wix Billing] app_removed: could not mark installation removed (apply migration 034):', error.message)
    // Still drop the tokens so nothing calls Wix for this site any more.
    await db.from('wix_installations').update({ access_token: null, refresh_token: null, updated_at: now }).eq('wix_instance_id', instanceId)
  }

  if (userId && await planCameFromWix(db, userId, instanceId)) {
    await endWixPlan(db, userId)
    console.log(`[Wix Billing] app_removed: Wix plan of user ${userId} ended (instance ${instanceId})`)
  }

  await db.from('system_settings').upsert({
    key:        `wix_billing_${instanceId}_${Date.now()}`,
    value:      { event: 'app_removed', instanceId, userId, timestamp: now },
    updated_at: now,
  }, { onConflict: 'key' })
  console.log('[Wix Billing] app_removed:', instanceId, 'user:', userId || '-')
}
