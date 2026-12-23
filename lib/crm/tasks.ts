// Task validation + enrichment shared by the dashboard API and the public API.
import { z } from 'zod'
import { isTaskPriority, isTaskStatus } from './core'
import type { DB, Person } from './server'
import { hiddenLink, type RecordAccess } from '@/lib/governance/scope'

const iso = z.string().refine(v => !Number.isNaN(Date.parse(v)), 'invalid date').transform(v => new Date(v).toISOString())

export const taskCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(4000).nullable().optional(),
  priority: z.string().refine(isTaskPriority).optional(),
  due_at: iso.nullable().optional(),
  remind_at: iso.nullable().optional(),
  assignee_id: z.string().uuid().nullable().optional(),
  contact_id: z.string().uuid().nullable().optional(),
  deal_id: z.string().uuid().nullable().optional(),
  conversation_id: z.string().uuid().nullable().optional(),
  kind: z.enum(['task', 'reminder']).optional(),
})

export const taskPatchSchema = taskCreateSchema.partial().extend({
  status: z.string().refine(isTaskStatus).optional(),
})

export type TaskCreate = z.infer<typeof taskCreateSchema>
export type TaskPatch = z.infer<typeof taskPatchSchema>

/** Reminder time of a new task: the due time when `remind_at` is absent, none when it is null. */
export const newTaskReminder = (t: TaskCreate): string | null => (t.remind_at === undefined ? t.due_at ?? null : t.remind_at)

const minute = (v: unknown) => (v ? Math.floor(Date.parse(String(v)) / 60_000) : null)

/** The reminder part of a change to a task, the same on the dashboard and in the API. */
export function reminderPatch(p: TaskPatch, task: { due_at: string | null; remind_at: string | null }): Record<string, unknown> {
  if (p.remind_at !== undefined) {
    // The dialog sends the time (to the minute) with every edit: only a new one is sent again.
    return { remind_at: p.remind_at, ...(minute(p.remind_at) !== minute(task.remind_at) ? { reminder_sent_at: null } : {}) }
  }
  // A new due date without its own reminder time moves a due-time reminder along ("no reminder" stays).
  if (p.due_at !== undefined && minute(task.remind_at) === minute(task.due_at) && minute(p.due_at) !== minute(task.due_at)) return { remind_at: p.due_at, reminder_sent_at: null }
  return {}
}

/** Contact, deal, conversation and assignee must belong to the account and be open to the caller. Returns an error code or null. */
export async function checkTaskLinks(db: DB, ownerId: string, people: Person[], t: Partial<TaskCreate>, access: RecordAccess, assigneeNow: string | null = null): Promise<string | null> {
  if (t.assignee_id && t.assignee_id !== assigneeNow && !people.some(p => p.id === t.assignee_id)) return 'invalid_assignee'
  if (t.contact_id) {
    const { data } = await db.from('contacts').select('id').eq('id', t.contact_id).eq('user_id', ownerId).maybeSingle()
    if (!data) return 'invalid_contact'
  }
  if (t.deal_id) {
    const { data } = await db.from('crm_deals').select('id').eq('id', t.deal_id).eq('user_id', ownerId).maybeSingle()
    if (!data) return 'invalid_deal'
  }
  if (t.conversation_id) {
    const { data } = await db.from('conversation_assignments').select('id, contact_id').eq('id', t.conversation_id).eq('owner_id', ownerId).maybeSingle()
    if (!data) return 'invalid_conversation'
  }
  const hidden = await hiddenLink(access, { contact: t.contact_id, deal: t.deal_id, conversation: t.conversation_id })
  return hidden && `invalid_${hidden}`
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Adds { contact: {id,name,phone} | null, assignee: {id,name} | null } to task rows. */
export async function enrichTasks(db: DB, ownerId: string, people: Person[], rows: any[]) {
  const ids = Array.from(new Set(rows.map(r => r.contact_id).filter(Boolean))) as string[]
  const contacts = new Map<string, { id: string; name: string | null; phone: string }>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from('contacts').select('id, name, phone').eq('user_id', ownerId).in('id', ids.slice(i, i + 200))
    for (const c of data || []) contacts.set(c.id, c as { id: string; name: string | null; phone: string })
  }
  // People who left the team keep their name on the tasks they still hold.
  const gone = Array.from(new Set(rows.map(r => r.assignee_id).filter(id => id && !people.some(p => p.id === id)))) as string[]
  const former = new Map<string, { id: string; name: string; avatar_url: string | null; former: true }>()
  for (let i = 0; i < gone.length; i += 200) {
    const { data } = await db.from('users').select('id, name, email, avatar_url').in('id', gone.slice(i, i + 200))
    for (const u of data || []) if (u.name || u.email) former.set(u.id, { id: u.id, name: u.name || u.email, avatar_url: u.avatar_url || null, former: true })
  }
  return rows.map(r => {
    const a = r.assignee_id ? people.find(p => p.id === r.assignee_id) : null
    return {
      ...r,
      contact: r.contact_id ? contacts.get(r.contact_id) || null : null,
      assignee: a ? { id: a.id, name: a.name, avatar_url: a.avatar_url } : former.get(r.assignee_id) || null,
    }
  })
}
