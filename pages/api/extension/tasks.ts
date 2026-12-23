import type { NextApiRequest, NextApiResponse } from 'next'
import { requireExtension, sendError } from '@/lib/extension/server'
import { recordVisible } from '@/lib/governance/scope'
import { z } from 'zod'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const createSchema = z.object({
  contact_id: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  due_at: z.string().refine(v => !Number.isNaN(Date.parse(v))).transform(v => new Date(v).toISOString()).nullable().optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
})

/**
 * POST  /api/extension/tasks { contact_id, title, due_at?, priority? }  — task for this customer, assigned to me
 * PATCH /api/extension/tasks?id=… { status: 'done' | 'open' }          — complete / reopen
 * Members without CRM edit may still complete their own tasks (like the dashboard).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['POST', 'PATCH'].includes(String(req.method))) { res.setHeader('Allow', 'POST, PATCH'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireExtension(req, res, 'crm', req.method === 'POST' ? 'edit' : 'view')
  if (!ctx) return
  try {
    if (req.method === 'POST') {
      const p = createSchema.safeParse(req.body || {})
      if (!p.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid_task' })
      const { data: c } = await ctx.db.from('contacts').select('id').eq('user_id', ctx.ownerId).eq('id', p.data.contact_id).maybeSingle()
      if (!c || !(await recordVisible(ctx.access, 'contact', c.id))) return res.status(404).json({ error: 'Contact not found' })
      const { data, error } = await ctx.db.from('crm_tasks').insert({
        user_id: ctx.ownerId, title: p.data.title, priority: p.data.priority || 'normal', due_at: p.data.due_at ?? null, remind_at: p.data.due_at ?? null,
        assignee_id: ctx.actorId, created_by: ctx.actorId, contact_id: p.data.contact_id, kind: 'task',
      }).select('id, title, status, priority, due_at, assignee_id, created_at').single()
      if (error) throw error
      return res.status(201).json({ task: data })
    }
    const id = String(req.query.id || '')
    if (!UUID_RE.test(id) || !(await recordVisible(ctx.access, 'task', id))) return res.status(404).json({ error: 'Not found' })
    const status = (req.body || {}).status
    if (status !== 'done' && status !== 'open') return res.status(400).json({ error: 'Invalid status', code: 'invalid_task' })
    const { data: task } = await ctx.db.from('crm_tasks').select('id, assignee_id, status').eq('user_id', ctx.ownerId).eq('id', id).maybeSingle()
    if (!task) return res.status(404).json({ error: 'Not found' })
    if (!ctx.can('crm', 'edit') && (task as { assignee_id?: string }).assignee_id !== ctx.actorId) return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
    const done = status === 'done'
    const { data, error } = await ctx.db.from('crm_tasks').update({
      status, completed_at: done ? new Date().toISOString() : null, completed_by: done ? ctx.actorId : null, updated_at: new Date().toISOString(),
    }).eq('user_id', ctx.ownerId).eq('id', id).select('id, title, status, priority, due_at, assignee_id, created_at').single()
    if (error) throw error
    return res.status(200).json({ task: data })
  } catch (e) {
    return sendError(res, e)
  }
}
