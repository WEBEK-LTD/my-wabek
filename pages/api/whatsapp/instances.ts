import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { getAuthUser, memberCan, requireAuth, requireMemberAccess, type MemberArea } from '@/lib/auth'
import { authenticateApiKey } from '@/lib/api-key-auth'
import { logAction, getClientIp } from '@/lib/middleware'
import { getAllowedInstances } from '@/lib/inbox-access'
import { toPublicInstance } from '@/lib/whatsapp'
import { missingStep, saveMetaInstance } from '@/lib/meta-instance'

// Connecting asks Meta several questions and registers a new number.
export const config = { maxDuration: 26 }

const createSchema = z.object({
  phone_number: z.string().min(5).max(32),
  display_name: z.string().max(100).optional(),
  phone_number_id: z.string().trim().regex(/^\d{5,30}$/),
  waba_id: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : typeof v === 'string' ? v.trim() : v),
    z.string().regex(/^\d{5,30}$/).optional()),
  access_token: z.string().trim().min(1).max(2048),
})

// Fields an integration (WHMCS / WordPress plugin, API key auth) may see.
const API_KEY_INSTANCE_FIELDS = ['id', 'display_name', 'phone_number', 'status', 'instance_type', 'is_default', 'created_at'] as const

/**
 * Sections that choose a number (a campaign's sender, the number of a rule …).
 * Who may open one of them, but not the numbers page, gets the names only.
 */
const NUMBER_PICKERS: MemberArea[] = ['campaigns', 'automation', 'inbox', 'contacts', 'journeys', 'crm', 'commerce', 'b2b', 'insights', 'ai_agent', 'crm_automation']
const SHORT_FIELDS = ['id', 'display_name', 'phone_number', 'status', 'instance_type', 'is_default'] as const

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

  const user = req.method === 'GET' ? await requireAuth(req, res) : await requireMemberAccess(req, res, 'instances')
  if (!user) return
  const full = memberCan(user, 'instances', String(req.method))
  if (!full && !NUMBER_PICKERS.some(area => memberCan(user, area, 'GET'))) {
    return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden', role: user.memberRole || 'viewer' })
  }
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
    if (!full) return res.status(200).json({ limited: true, instances: rows.map(r => Object.fromEntries(SHORT_FIELDS.map(k => [k, r[k] ?? null]))) })
    return res.status(200).json({ instances: rows.map(r => toPublicInstance(r)) })
  }

  if (req.method === 'POST') {
    const parsed = createSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Invalid data', details: parsed.error.errors })
    const body = parsed.data
    try {
      const saved = await saveMetaInstance({
        userId: user.userId, actualUserId: user.actualUserId, token: body.access_token, typed: true,
        phoneNumberId: body.phone_number_id, wabaId: body.waba_id,
        phoneNumber: body.phone_number, displayName: body.display_name?.trim(),
      })
      if (!saved.ok) {
        if (saved.code !== 'meta_lookup_failed') return res.status(saved.status).json({ error: saved.error, code: saved.code })
        const reason = saved.problem?.message
        return res.status(400).json({ error: `Meta rejected these credentials: ${reason}`, code: 'meta_rejected', meta_reason: reason, problem: saved.problem?.code })
      }

      await logAction({ userId: user.userId, action: 'create_instance', resource: 'whatsapp_instance', resourceId: saved.instanceId, ipAddress: getClientIp(req) })

      // What is still missing (registration, incoming messages) stays on the
      // number's row; the warning fields are for older dashboards and apps.
      const { webhook } = saved
      return res.status(saved.reconnected ? 200 : 201).json({
        instance: toPublicInstance(saved.instance), reconnected: saved.reconnected,
        webhook_warning: missingStep(saved),
        webhook_warning_code: !webhook ? undefined : webhook.code === 'no_waba' ? 'no_waba' : webhook.message ? 'subscribe_failed' : 'subscribe_unconfirmed',
        meta_reason: webhook?.message,
      })
    } catch (err) {
      console.error('[instances] create failed:', (err as Error)?.message)
      return res.status(500).json({ error: 'Failed to create instance' })
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
