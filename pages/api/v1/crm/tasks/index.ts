import type { NextApiRequest, NextApiResponse } from 'next'
import { isTaskStatus, isUuidLike, TASK_STATUSES } from '@/lib/crm/core'
import { notifyTaskAssigned } from '@/lib/crm/notify'
import { accountPeople, crmDbError, str } from '@/lib/crm/server'
import { checkTaskLinks, newTaskReminder, taskCreateSchema } from '@/lib/crm/tasks'
import { publicTask, v1Crm } from '@/lib/crm/v1'
import { apiRecordAccess, applyAccess } from '@/lib/governance/scope'
import { refuseParams } from '@/lib/api-params'

/**
 * GET  /api/v1/crm/tasks?status=open|done|cancelled&assignee_id&contact_id&deal_id&due_before&limit (≤ 200)&page
 *   → { tasks, total, page, limit }   open tasks: earliest due first
 * POST /api/v1/crm/tasks { title, description?, priority?, due_at?, remind_at?, assignee_id?, contact_id?, deal_id? }
 *   → 201 { task }   no assignee → the account owner; no remind_at → the due time, null → no reminder
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Crm(req, res, ['GET', 'POST'])
  if (!ctx) return
  const { db, ownerId } = ctx
  const access = await apiRecordAccess(ctx.auth)
  if (req.method === 'GET') {
    if (refuseParams(res, req.query, { status: TASK_STATUSES, assignee_id: 'uuid', contact_id: 'uuid', deal_id: 'uuid' })) return
    let q = applyAccess(db.from('crm_tasks').select('*', { count: 'exact' }).eq('user_id', ownerId), access, 'task')
    const status = str(req.query.status)
    if (isTaskStatus(status)) q = q.eq('status', status)
    for (const k of ['assignee_id', 'contact_id', 'deal_id'] as const) {
      const v = str(req.query[k])
      if (isUuidLike(v)) q = q.eq(k, v)
    }
    const dueBefore = str(req.query.due_before)
    if (dueBefore && !Number.isNaN(Date.parse(dueBefore))) q = q.lte('due_at', new Date(dueBefore).toISOString())
    const limit = Math.min(Math.max(parseInt(str(req.query.limit) || '100', 10) || 100, 1), 200)
    const page = Math.max(parseInt(str(req.query.page) || '1', 10) || 1, 1)
    const { data, error, count } = await q.order('due_at', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }).order('id').range((page - 1) * limit, page * limit - 1)
    if (error) return crmDbError(res, error, 'v1 tasks')
    return res.status(200).json({ tasks: (data || []).map(publicTask), total: count || 0, page, limit })
  }
  const parsed = taskCreateSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid_request', details: parsed.error.errors })
  const t = parsed.data
  try {
    const people = await accountPeople(db, ownerId)
    const bad = await checkTaskLinks(db, ownerId, people, t, access)
    if (bad) return res.status(400).json({ error: 'Invalid task link', code: bad })
    const assignee = t.assignee_id ?? ctx.actorId ?? ownerId
    const { data, error } = await db.from('crm_tasks').insert({
      user_id: ownerId, title: t.title, description: t.description?.trim() || null, priority: t.priority || 'normal',
      due_at: t.due_at ?? null, remind_at: newTaskReminder(t), assignee_id: assignee, created_by: ctx.actorId || access.memberId,
      contact_id: t.contact_id ?? null, deal_id: t.deal_id ?? null, conversation_id: t.conversation_id ?? null, kind: t.kind || 'task',
    }).select().single()
    if (error) return crmDbError(res, error, 'v1 task create')
    if (assignee !== ctx.actorId) await notifyTaskAssigned({ ownerId, assigneeId: assignee, byName: 'API', taskId: data.id, title: data.title })
    return res.status(201).json({ task: publicTask(data) })
  } catch (e) {
    return crmDbError(res, e, 'v1 task create')
  }
}
