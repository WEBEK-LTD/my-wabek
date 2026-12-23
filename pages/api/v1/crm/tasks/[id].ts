import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuidLike } from '@/lib/crm/core'
import { accountPeople, crmDbError, str } from '@/lib/crm/server'
import { checkTaskLinks, reminderPatch, taskPatchSchema } from '@/lib/crm/tasks'
import { publicTask, v1Crm } from '@/lib/crm/v1'
import { apiRecordAccess, recordVisible } from '@/lib/governance/scope'
import { deleteFailed, governDelete } from '@/lib/governance/audit'

/** GET / PATCH / DELETE /api/v1/crm/tasks/:id — PATCH takes any task field and status (open|done|cancelled). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Crm(req, res, ['GET', 'PATCH', 'DELETE'])
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = str(req.query.id)
  const access = await apiRecordAccess(ctx.auth)
  if (!isUuidLike(id) || !(await recordVisible(access, 'task', id))) return res.status(404).json({ error: 'Task not found', code: 'not_found' })
  const { data: task, error } = await db.from('crm_tasks').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (error) return crmDbError(res, error, 'v1 task')
  if (!task) return res.status(404).json({ error: 'Task not found', code: 'not_found' })
  if (req.method === 'GET') return res.status(200).json({ task: publicTask(task) })
  if (req.method === 'DELETE') {
    if (!(await governDelete(req, { userId: ownerId, actualUserId: ctx.auth.actualUserId || ctx.auth.createdBy || undefined, email: '' }, 'task', id, task))) return deleteFailed(res) // recycle bin + audit (governance)
    const { error: dErr } = await db.from('crm_tasks').delete().eq('id', id).eq('user_id', ownerId)
    if (dErr) return crmDbError(res, dErr, 'v1 task delete')
    return res.status(200).json({ success: true })
  }
  const parsed = taskPatchSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid_request', details: parsed.error.errors })
  const p = parsed.data
  try {
    const links = { ...p }
    for (const k of ['contact_id', 'deal_id', 'conversation_id'] as const) if (p[k] === task[k]) delete links[k]
    const bad = await checkTaskLinks(db, ownerId, await accountPeople(db, ownerId), links, access, task.assignee_id)
    if (bad) return res.status(400).json({ error: 'Invalid task link', code: bad })
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    for (const k of ['title', 'description', 'priority', 'due_at', 'assignee_id', 'contact_id', 'deal_id', 'conversation_id'] as const) if (p[k] !== undefined) patch[k] = p[k]
    Object.assign(patch, reminderPatch(p, task))
    if (p.status && p.status !== task.status) {
      patch.status = p.status
      patch.completed_at = p.status === 'done' ? new Date().toISOString() : null
      patch.completed_by = p.status === 'done' ? ctx.actorId : null
    }
    const { data, error: uErr } = await db.from('crm_tasks').update(patch).eq('id', id).eq('user_id', ownerId).select().single()
    if (uErr) return crmDbError(res, uErr, 'v1 task update')
    return res.status(200).json({ task: publicTask(data) })
  } catch (e) {
    return crmDbError(res, e, 'v1 task update')
  }
}
