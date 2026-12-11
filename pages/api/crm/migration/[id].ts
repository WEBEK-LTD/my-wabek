import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { customerCanCancel } from '@/lib/migration/service'
import { addEvent, customerView, dbError } from '@/lib/migration/server'

// POST /api/crm/migration/:id { action: 'cancel' } | { action: 'note', note }
//   cancel: only before the work starts (requested / scheduled). note: a message to the WABEK team.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'migration', { write: true })
  if (!user) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  try {
    const { data: p, error } = await db.from('migration_projects').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
    if (error) throw error
    if (!p) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    const actor = user.actualUserId || user.userId
    if (req.body?.action === 'cancel') {
      if (!customerCanCancel(p.status)) return res.status(409).json({ error: 'The migration has started; ask the team to stop it', code: 'cannot_cancel' })
      const { data, error: upErr } = await db.from('migration_projects').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.userId).select('*').single()
      if (upErr) throw upErr
      await addEvent(db, { project_id: id, user_id: user.userId, kind: 'status', status: 'cancelled', actor: 'customer', actor_id: actor })
      return res.status(200).json({ project: customerView(data) })
    }
    if (req.body?.action === 'note') {
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 2000) : ''
      if (!note) return res.status(400).json({ error: 'Write a message', code: 'invalid_fields', fields: ['note'] })
      if (p.status === 'cancelled' || p.status === 'done') return res.status(409).json({ error: 'The project is closed', code: 'closed' })
      await addEvent(db, { project_id: id, user_id: user.userId, kind: 'note', note, actor: 'customer', actor_id: actor })
      await db.from('migration_projects').update({ updated_at: new Date().toISOString() }).eq('id', id)
      return res.status(200).json({ ok: true })
    }
    return res.status(400).json({ error: 'Unknown action', code: 'invalid_input' })
  } catch (e) {
    return dbError(res, e, 'project')
  }
}
