import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { normalizePhone } from '@/lib/crm-qw/logic'
import { actorOf, audit, dbError, loadSettings, requireQwAccess } from '@/lib/crm-qw/server'

// GET /api/crm/cod/blocklist · POST { phone, reason } · DELETE ?id=
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireQwAccess(req, res, 'orders')
  if (!user) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const { data, error } = await db.from('crm_phone_blocklist').select('id, phone, reason, created_at').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(1000)
      if (error) throw error
      return res.status(200).json({ entries: data || [] })
    }
    if (req.method === 'POST') {
      const cc = (await loadSettings(db, user.userId)).cod.default_country_code
      const phone = normalizePhone(req.body?.phone, cc)
      if (!phone) return res.status(400).json({ error: 'Enter the number in international format', code: 'invalid_phone' })
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : null
      const { data, error } = await db.from('crm_phone_blocklist').upsert({ user_id: user.userId, phone, reason, created_by: actorOf(user).actorId }, { onConflict: 'user_id,phone' }).select('id, phone, reason, created_at').maybeSingle()
      if (error) throw error
      await audit(db, { userId: user.userId, entity: 'settings', action: 'phone_blocked', detail: { phone }, ...actorOf(user) })
      return res.status(201).json({ entry: data })
    }
    if (req.method === 'DELETE') {
      const id = String(req.query.id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
      const { error } = await db.from('crm_phone_blocklist').delete().eq('id', id).eq('user_id', user.userId)
      if (error) throw error
      await audit(db, { userId: user.userId, entity: 'settings', action: 'phone_unblocked', detail: { id }, ...actorOf(user) })
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return dbError(res, e, 'blocklist')
  }
}
