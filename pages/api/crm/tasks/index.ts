import type { NextApiRequest, NextApiResponse } from 'next'
import { memberCan } from '@/lib/auth'
import { isUuidLike } from '@/lib/crm/core'
import { notifyTaskAssigned } from '@/lib/crm/notify'
import { accountPeople, crmDbError, requireCrm, str } from '@/lib/crm/server'
import { checkTaskLinks, enrichTasks, newTaskReminder, taskCreateSchema } from '@/lib/crm/tasks'
import { recordScopeFor, applyScope, SCOPE_COLUMNS } from '@/lib/governance/scope'

/**
 * GET  /api/crm/tasks
 *   ?scope=mine (default) | all | <user id>   whose tasks
 *   &status=open (default) | done | all
 *   &contact_id | &deal_id | &conversation_id  tasks linked to one record (any assignee)
 *   → { tasks: [...task, contact, assignee], me }
 *   Open tasks: earliest due first (no due date last); done: latest first. ≤ 500.
 * POST /api/crm/tasks { title, description?, priority?, due_at?, remind_at?,
 *   assignee_id?, contact_id?, deal_id?, conversation_id?, kind? } → { task }
 *   No remind_at + a due_at → the reminder goes out at the due time; remind_at null → no reminder.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx

  if (req.method === 'GET') {
    const status = str(req.query.status) || 'open'
    let q = db.from('crm_tasks').select('*').eq('user_id', ownerId)
    q = applyScope(q, await recordScopeFor(ctx.user), SCOPE_COLUMNS.task) // governance #99
    const contactId = str(req.query.contact_id), dealId = str(req.query.deal_id), convId = str(req.query.conversation_id)
    const linked = isUuidLike(contactId) || isUuidLike(dealId) || isUuidLike(convId)
    if (isUuidLike(contactId)) q = q.eq('contact_id', contactId)
    if (isUuidLike(dealId)) q = q.eq('deal_id', dealId)
    if (isUuidLike(convId)) q = q.eq('conversation_id', convId)
    if (!linked) {
      const scope = str(req.query.scope) || 'mine'
      if (scope === 'mine') q = q.eq('assignee_id', ctx.actorId)
      else if (isUuidLike(scope)) q = q.eq('assignee_id', scope)
    }
    if (status === 'open' || status === 'done') q = q.eq('status', status)
    q = status === 'open'
      ? q.order('due_at', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false })
      : q.order('completed_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false })
    const { data, error } = await q.limit(500)
    if (error) return crmDbError(res, error, 'tasks list')
    try {
      const people = await accountPeople(db, ownerId)
      return res.status(200).json({ tasks: await enrichTasks(db, ownerId, people, data || []), me: ctx.actorId, can_edit: memberCan(ctx.user, 'crm', 'POST') })
    } catch (e) {
      return crmDbError(res, e, 'tasks enrich')
    }
  }

  const parsed = taskCreateSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid_task', details: parsed.error.errors })
  const t = parsed.data
  try {
    const people = await accountPeople(db, ownerId)
    const bad = await checkTaskLinks(db, ownerId, people, t)
    if (bad) return res.status(400).json({ error: 'Invalid task link', code: bad })
    const assignee = t.assignee_id === undefined ? ctx.actorId : t.assignee_id
    const { data: task, error } = await db.from('crm_tasks').insert({
      user_id: ownerId,
      title: t.title,
      description: t.description?.trim() || null,
      priority: t.priority || 'normal',
      due_at: t.due_at ?? null,
      remind_at: newTaskReminder(t),
      assignee_id: assignee,
      created_by: ctx.actorId,
      contact_id: t.contact_id ?? null,
      deal_id: t.deal_id ?? null,
      conversation_id: t.conversation_id ?? null,
      kind: t.kind || 'task',
    }).select().single()
    if (error) return crmDbError(res, error, 'task create')
    if (assignee && assignee !== ctx.actorId) {
      const by = people.find(p => p.id === ctx.actorId)?.name || ''
      await notifyTaskAssigned({ ownerId, assigneeId: assignee, byName: by, taskId: task.id, title: task.title })
    }
    const [out] = await enrichTasks(db, ownerId, people, [task])
    return res.status(201).json({ task: out })
  } catch (e) {
    return crmDbError(res, e, 'task create')
  }
}
