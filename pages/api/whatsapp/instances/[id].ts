import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { logAction, getClientIp } from '@/lib/middleware'
import { toPublicInstance } from '@/lib/whatsapp'
import { numberImpact, removeNumber } from '@/lib/number-removal'

// Deleting a number also moves its message history (lib/number-removal.ts).
export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'instances')
  if (!user) return
  const db = supabaseAdmin()
  const id = typeof req.query.id === 'string' ? req.query.id : ''

  const { data: instance } = await db
    .from('whatsapp_instances')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.userId)
    .maybeSingle()

  if (!instance || !(await memberMayUseInstance(db, user, instance.id))) return res.status(404).json({ error: 'Instance not found' })

  if (req.method === 'GET') {
    if (!req.query.impact) return res.status(200).json({ instance: toPublicInstance(instance) })
    // ?impact=1: what deleting the number would stop (confirmation dialog).
    try {
      return res.status(200).json({ instance: toPublicInstance(instance), impact: await numberImpact(db, user.userId, instance.id) })
    } catch (e) {
      console.error('[instances] impact failed:', (e as Error)?.message)
      return res.status(500).json({ error: 'Failed to load instance' })
    }
  }

  if (req.method === 'PUT') {
    // Whitelist: clients may rename an instance. Status is owned by the
    // server (Meta webhooks / Baileys events), never set by the client.
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (typeof req.body?.display_name === 'string') update.display_name = req.body.display_name.trim().slice(0, 100) || null
    // Make this the account's default sending number (only one default per account).
    if (req.body?.is_default === true) {
      const { data: owned } = await db.from('whatsapp_instances').select('id').eq('id', id).eq('user_id', user.userId).maybeSingle()
      if (!owned) return res.status(404).json({ error: 'Instance not found' })
      await db.from('whatsapp_instances').update({ is_default: false }).eq('user_id', user.userId).neq('id', id)
      update.is_default = true
    }
    const { data, error } = await db
      .from('whatsapp_instances')
      .update(update)
      .eq('id', id)
      .eq('user_id', user.userId)
      .select('*')
      .single()
    if (error) return res.status(500).json({ error: 'Failed to update instance' })
    return res.status(200).json({ instance: toPublicInstance(data) })
  }

  if (req.method === 'DELETE') {
    let removal: Awaited<ReturnType<typeof removeNumber>>
    try {
      removal = await removeNumber({ ownerId: user.userId, instanceId: instance.id, byUserId: user.actualUserId || user.userId })
    } catch (e) {
      console.error(`[instances] delete failed for ${instance.id}:`, (e as Error)?.message)
      return res.status(500).json({ error: 'Failed to delete the number. Nothing was changed.', code: 'delete_failed' })
    }
    if (!removal) return res.status(404).json({ error: 'Instance not found' })
    await logAction({ userId: user.userId, action: 'delete_instance', resource: 'whatsapp_instance', resourceId: id, details: { ...removal, by: user.actualUserId || null }, ipAddress: getClientIp(req) })
    return res.status(200).json({ success: true, removal })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
