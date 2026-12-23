import type { NextApiRequest, NextApiResponse } from 'next'
import { memberCan } from '@/lib/auth'
import { isUuidLike } from '@/lib/crm/core'
import { notifyTaskAssigned } from '@/lib/crm/notify'
import { accountPeople, crmDbError, requireCrm, str } from '@/lib/crm/server'
import { checkTaskLinks, enrichTasks, taskPatchSchema } from '@/lib/crm/tasks'
import { recordAccess, recordVisible } from '@/lib/governance/scope'
import { auditChange, governDelete } from '@/lib/governance/audit'

const minute = (v: string | null) => (v ? Math.floor(Date.parse(v) / 60_000) : null)

/**
 * GET    /api/crm/tasks/:id → { task }
 * PATCH  /api/crm/tasks/:id { …any task field, status: open|done|cancelled }
 *        Snooze = a new remind_at (the reminder is sent again). A member with
 *        CRM view only may complete / reopen / snooze tasks assigned to them.
 * DELETE /api/crm/tasks/:id
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PATCH', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res, { write: false })
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = str(req.query.id)
  if (!isUuidLike(id)) return res.status(404).json({ error: 'Task not found' })
  const access = await recordAccess(ctx.user)
  if (!(await recordVisible(access, 'task', id))) return res.status(404).json({ error: 'Task not found', code: 'not_found' })
  const { data: task, error } = await db.from('crm_tasks').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (error) return crmDbError(res, error, 'task load')
  if (!task) return res.status(404).json({ error: 'Task not found' })
  const canEdit = memberCan(ctx.user, 'crm', 'POST')
  const forbidden = () => res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })

  try {
    const people = await accountPeople(db, ownerId)
    if (req.method === 'GET') {
      const [out] = await enrichTasks(db, ownerId, people, [task])
      return res.status(200).json({ task: out })
    }
    if (req.method === 'DELETE') {
      if (!canEdit) return forbidden()
      await governDelete(req, ctx.user, 'task', id, task) // recycle bin + audit (governance)
      const { error: delErr } = await db.from('crm_tasks').delete().eq('id', id).eq('user_id', ownerId)
      if (delErr) return crmDbError(res, delErr, 'task delete')
      return res.status(200).json({ success: true })
    }

    const parsed = taskPatchSchema.safeParse(req.body || {})
    if (!parsed.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid_task', details: parsed.error.errors })
    const p = parsed.data
    const own = task.assignee_id === ctx.actorId
    const selfServiceOnly = Object.keys(p).every(k => k === 'status' || k === 'remind_at')
    if (!canEdit && !(own && selfServiceOnly)) return forbidden()
    // Only new links are checked: a task may keep the ones it already has.
    const links = { ...p }
    for (const k of ['contact_id', 'deal_id', 'conversation_id'] as const) if (p[k] === task[k]) delete links[k]
    const bad = await checkTaskLinks(db, ownerId, people, links, access, task.assignee_id)
    if (bad) return res.status(400).json({ error: 'Invalid task link', code: bad })

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    for (const k of ['title', 'priority', 'due_at', 'assignee_id', 'contact_id', 'deal_id', 'conversation_id', 'kind'] as const) {
      if (p[k] !== undefined) patch[k] = p[k]
    }
    if (p.description !== undefined) patch.description = p.description?.trim() || null
    if (p.remind_at !== undefined) {
      patch.remind_at = p.remind_at
      // The dialog sends the time (to the minute) with every edit: only a new one is sent again.
      if (minute(p.remind_at) !== minute(task.remind_at)) patch.reminder_sent_at = null
    }
    // A new due date without its own reminder time moves a due-time reminder along ("no reminder" stays).
    else if (p.due_at !== undefined && task.remind_at === task.due_at) { patch.remind_at = p.due_at; patch.reminder_sent_at = null }
    if (p.status && p.status !== task.status) {
      patch.status = p.status
      patch.completed_at = p.status === 'done' ? new Date().toISOString() : null
      patch.completed_by = p.status === 'done' ? ctx.actorId : null
    }
    const { data: updated, error: upErr } = await db.from('crm_tasks').update(patch).eq('id', id).eq('user_id', ownerId).select().single()
    if (upErr) return crmDbError(res, upErr, 'task update')
    await auditChange(req, ctx.user, 'task', id, task, updated)
    if (p.assignee_id && p.assignee_id !== task.assignee_id && p.assignee_id !== ctx.actorId) {
      const by = people.find(x => x.id === ctx.actorId)?.name || ''
      await notifyTaskAssigned({ ownerId, assigneeId: p.assignee_id, byName: by, taskId: id, title: updated.title })
    }
    const [out] = await enrichTasks(db, ownerId, people, [updated])
    return res.status(200).json({ task: out })
  } catch (e) {
    return crmDbError(res, e, 'task')
  }
}
