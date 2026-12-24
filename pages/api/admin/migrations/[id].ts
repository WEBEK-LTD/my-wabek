import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { CHECKLIST_KEYS, canMove, normalizeChecklist, toggleChecklist } from '@/lib/migration/service'
import { addEvent, dbError } from '@/lib/migration/server'

// GET   /api/admin/migrations/:id → project, all events (internal too), linked imports
// PATCH /api/admin/migrations/:id
//   { status?, checklist?: { key, done }, scheduled_at?, customer_note?, admin_note?, billing?, price?, link_email?, note?, internal? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  try {
    const { data: p, error } = await db.from('migration_projects').select('*, owner:user_id(email, name)').eq('id', id).maybeSingle()
    if (error) throw error
    if (!p) return res.status(404).json({ error: 'Not found' })

    if (req.method === 'GET') {
      const [{ data: events }, { data: imports }] = await Promise.all([
        db.from('migration_project_events').select('*').eq('project_id', id).order('created_at', { ascending: false }).limit(200),
        db.from('contact_import_jobs').select('id, source, status, created_count, updated_count, notes_count, created_at, rolled_back_at').eq('project_id', id).order('created_at', { ascending: false }).limit(50),
      ])
      return res.status(200).json({ project: { ...p, checklist: normalizeChecklist(p.checklist) }, events: events || [], imports: imports || [] })
    }
    if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })

    const b = req.body || {}
    const now = new Date().toISOString()
    const patch: Record<string, unknown> = { updated_at: now }
    const events: Parameters<typeof addEvent>[1][] = []
    const ev = (e: Omit<Parameters<typeof addEvent>[1], 'project_id' | 'user_id' | 'actor' | 'actor_id'>) => events.push({ project_id: id, user_id: p.user_id, actor: 'admin', actor_id: admin.userId, ...e })

    if (typeof b.status === 'string' && b.status !== p.status) {
      if (!canMove(p.status, b.status)) return res.status(409).json({ error: `Cannot move from ${p.status} to ${b.status}`, code: 'invalid_transition' })
      patch.status = b.status
      patch.completed_at = b.status === 'done' ? now : null
      ev({ kind: 'status', status: b.status })
    }
    if (b.checklist && typeof b.checklist === 'object' && (CHECKLIST_KEYS as readonly string[]).includes(String(b.checklist.key))) {
      patch.checklist = toggleChecklist(normalizeChecklist(p.checklist), String(b.checklist.key), b.checklist.done === true, now)
      ev({ kind: 'checklist', note: `${b.checklist.key}:${b.checklist.done === true ? 'done' : 'open'}` })
    }
    if (b.scheduled_at !== undefined) {
      if (b.scheduled_at === null || b.scheduled_at === '') patch.scheduled_at = null
      else if (Number.isNaN(Date.parse(String(b.scheduled_at)))) return res.status(400).json({ error: 'Invalid date', code: 'invalid_fields', fields: ['scheduled_at'] })
      else patch.scheduled_at = new Date(String(b.scheduled_at)).toISOString()
    }
    if (typeof b.customer_note === 'string') patch.customer_note = b.customer_note.trim().slice(0, 2000) || null
    if (typeof b.admin_note === 'string') patch.admin_note = b.admin_note.trim().slice(0, 4000) || null
    if (['free_annual', 'free_admin', 'paid', 'quote'].includes(String(b.billing))) {
      patch.billing = b.billing
      if (b.billing !== 'paid') patch.price = 0
    }
    if (b.price !== undefined) {
      const n = Number(b.price)
      if (!Number.isFinite(n) || n < 0 || n > 100000) return res.status(400).json({ error: 'Invalid price', code: 'invalid_fields', fields: ['price'] })
      patch.price = Math.round(n * 100) / 100
    }
    if (typeof b.link_email === 'string' && b.link_email.trim()) {
      // A public lead → the account that signed up with this email.
      const { data: u, error: lookErr } = await db.from('users').select('id').eq('email', b.link_email.trim().toLowerCase()).maybeSingle()
      if (lookErr) throw lookErr
      if (!u) return res.status(404).json({ error: 'No account with this email', code: 'user_not_found' })
      patch.user_id = u.id
      await db.from('migration_project_events').update({ user_id: u.id }).eq('project_id', id).is('user_id', null)
    }
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 2000) : ''
    if (note) ev({ kind: 'note', note, internal: b.internal === true })

    const { data, error: upErr } = await db.from('migration_projects').update(patch).eq('id', id).select('*, owner:user_id(email, name)').single()
    if (upErr) throw upErr
    for (const e of events) await addEvent(db, { ...e, user_id: (patch.user_id as string) || p.user_id })
    await logAction({ userId: admin.userId, action: 'admin_migration_updated', resource: 'migration', details: { id, fields: Object.keys(patch) } })
    return res.status(200).json({ project: { ...data, checklist: normalizeChecklist(data.checklist) } })
  } catch (e) {
    return dbError(res, e, 'admin.item')
  }
}
