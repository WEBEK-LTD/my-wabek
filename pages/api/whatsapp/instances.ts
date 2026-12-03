import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { getAuthUser, requireMemberAccess } from '@/lib/auth'
import { authenticateApiKey } from '@/lib/api-key-auth'
import { logAction, getClientIp } from '@/lib/middleware'
import { getAllowedInstances } from '@/lib/inbox-access'
import { getPhoneNumberInfo, metaErrorText, toPublicInstance, GRAPH_SUBSCRIBE_BASE_URL } from '@/lib/whatsapp'
import { checkInstanceCreateAllowed } from '@/lib/wa-smart-send'
import { v4 as uuidv4 } from 'uuid'

const createSchema = z.object({
  phone_number: z.string().min(5).max(32),
  display_name: z.string().max(100).optional(),
  phone_number_id: z.string().trim().regex(/^\d{5,30}$/),
  waba_id: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : typeof v === 'string' ? v.trim() : v),
    z.string().regex(/^\d{5,30}$/).optional()),
  access_token: z.string().trim().min(1).max(2048),
})

const NUMBER_IN_USE_ERROR = 'This WhatsApp number (Phone Number ID) is already connected to another WABEK account. Remove it from that account first, or contact support.'

// Fields an integration (WHMCS / WordPress plugin, API key auth) may see.
const API_KEY_INSTANCE_FIELDS = ['id', 'display_name', 'phone_number', 'status', 'instance_type', 'is_default', 'created_at'] as const

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // GET also accepts an API key (plugins list the account's numbers).
  if (req.method === 'GET') {
    const session = await getAuthUser(req)
    if (!session.ok) {
      const apiAuth = await authenticateApiKey(req, { route: '/api/whatsapp/instances' })
      if (!apiAuth) return res.status(session.status).json({ error: session.error })
      const { data, error } = await supabaseAdmin()
        .from('whatsapp_instances')
        .select(API_KEY_INSTANCE_FIELDS.join(','))
        .eq('user_id', apiAuth.userId)
        .order('created_at', { ascending: false })
      if (error) return res.status(500).json({ error: 'Failed to load instances' })
      const rows = (data || []) as unknown as Record<string, unknown>[]
      return res.status(200).json({
        instances: rows.map(r => {
          const out: Record<string, unknown> = {}
          for (const k of API_KEY_INSTANCE_FIELDS) out[k] = r[k] ?? null
          return out
        }),
      })
    }
  }

  const user = await requireMemberAccess(req, res, 'instances')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    // select('*') then an allowlist: access_token never leaves the server
    const { data, error } = await db
      .from('whatsapp_instances')
      .select('*')
      .eq('user_id', user.userId)
      .order('created_at', { ascending: false })
    if (error) return res.status(500).json({ error: 'Failed to load instances' })
    // Members limited to some numbers (Team → Inboxes) only see those.
    const allowed = user.actualUserId ? await getAllowedInstances(db, user.actualUserId, user.userId) : null
    const rows = (data || []).filter(r => !allowed || allowed.includes(r.id))
    return res.status(200).json({ instances: rows.map(r => toPublicInstance(r)) })
  }

  if (req.method === 'POST') {
    try {
      const body = createSchema.parse(req.body)

      // One account per Cloud API number: two accounts registering the same
      // phone_number_id would make the webhook ignore the number for both.
      const { data: sameNumber } = await db.from('whatsapp_instances')
        .select('id, user_id, created_at')
        .eq('phone_number_id', body.phone_number_id)
        .order('created_at', { ascending: false })
        .limit(10)
      if (sameNumber?.some(r => r.user_id !== user.userId)) {
        return res.status(409).json({ error: NUMBER_IN_USE_ERROR, code: 'number_in_use' })
      }
      // Already connected on this account: refresh that row (reconnect)
      // instead of adding a duplicate.
      const ownRow = sameNumber?.find(r => r.user_id === user.userId) || null

      // Plan limit applies to CREATING instances only (existing ones keep working)
      if (!ownRow) {
        const limit = await checkInstanceCreateAllowed(user.userId)
        if (!limit.allowed) return res.status(403).json({ error: limit.error, code: 'PLAN_LIMIT' })
      }

      // Verify the credentials work
      let displayName = body.display_name
      try {
        const info = await getPhoneNumberInfo(body.phone_number_id, body.access_token)
        displayName = displayName || (info.verified_name as string) || body.phone_number
      } catch (err) {
        const reason = metaErrorText(err)
        console.error('[instances] Meta credential check failed:', reason)
        return res.status(400).json({ error: `Meta rejected these credentials: ${reason}`, code: 'meta_rejected', meta_reason: reason })
      }

      const fields = {
        phone_number: body.phone_number,
        display_name: displayName,
        phone_number_id: body.phone_number_id,
        waba_id: body.waba_id,
        access_token: body.access_token,
        status: 'connected',
        webhook_url: `${process.env.NEXT_PUBLIC_APP_URL}/api/whatsapp/webhook`,
      }
      const { data, error } = ownRow
        ? await db.from('whatsapp_instances')
          .update({ ...fields, updated_at: new Date().toISOString() })
          .eq('id', ownRow.id).eq('user_id', user.userId)
          .select('*').single()
        : await db.from('whatsapp_instances').insert({ id: uuidv4(), user_id: user.userId, ...fields }).select('*').single()

      if (error) {
        // Unique violation from the one-owner-per-number guard (migration 042):
        // another account claimed the number at the same moment.
        if (error.code === '23505') return res.status(409).json({ error: NUMBER_IN_USE_ERROR, code: 'number_in_use' })
        console.error('[instances] create failed:', error.message)
        return res.status(500).json({ error: 'Failed to create instance' })
      }

      // Subscribe our App to this WABA's webhooks — required for Meta to
      // send inbound message/status webhooks. Non-fatal: the token may lack
      // `whatsapp_business_management` permission (#200), in which case we
      // surface a warning so the user can fix it via the
      // "Fix Webhook Subscription" button or Graph API Explorer.
      // `webhook_warning_code` lets the dashboard show the warning in the
      // user's language; `webhook_warning` stays for API clients.
      let webhookWarning: string | undefined
      let webhookWarningCode: 'subscribe_failed' | 'subscribe_unconfirmed' | 'subscribe_error' | 'no_waba' | undefined
      let metaReason: string | undefined
      if (body.waba_id) {
        try {
          const subRes = await fetch(`${GRAPH_SUBSCRIBE_BASE_URL}/${body.waba_id}/subscribed_apps`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${body.access_token}` },
          })
          const subData = await subRes.json()
          if (!subData?.success) {
            metaReason = subData?.error?.message || undefined
            webhookWarningCode = metaReason ? 'subscribe_failed' : 'subscribe_unconfirmed'
            webhookWarning = metaReason
              ? `Webhook subscription failed: ${metaReason}. Incoming messages won't arrive until this is fixed (use the "Fix Webhook Subscription" button).`
              : 'Webhook subscription did not return success. Incoming messages may not arrive.'
          }
        } catch {
          webhookWarningCode = 'subscribe_error'
          webhookWarning = 'Could not subscribe to webhooks. Incoming messages won\'t arrive until this is fixed.'
        }
      } else {
        webhookWarningCode = 'no_waba'
        webhookWarning = 'No WABA ID provided — incoming messages will NOT arrive. Add the WhatsApp Business Account ID and use "Fix Webhook Subscription".'
      }

      await logAction({ userId: user.userId, action: 'create_instance', resource: 'whatsapp_instance', resourceId: data.id, ipAddress: getClientIp(req) })

      return res.status(ownRow ? 200 : 201).json({
        instance: toPublicInstance(data), reconnected: !!ownRow,
        webhook_warning: webhookWarning, webhook_warning_code: webhookWarningCode, meta_reason: metaReason,
      })
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: 'Invalid data', details: err.errors })
      return res.status(500).json({ error: 'Failed to create instance' })
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
