// CRM helpers for the app (same rules as lib/crm/core.ts on the web app).
import { api, ApiError } from './api'

export interface CrmTask {
  id: string
  title: string
  description: string | null
  status: 'open' | 'done' | 'cancelled'
  priority: 'low' | 'normal' | 'high' | 'urgent'
  due_at: string | null
  remind_at: string | null
  reminder_sent_at?: string | null
  assignee_id: string | null
  contact_id: string | null
  kind?: 'task' | 'reminder'
  contact?: { id: string; name: string | null; phone: string } | null
  assignee?: { id: string; name: string; avatar_url: string | null } | null
}

export interface CrmPerson { id: string; name: string; email: string; avatar_url: string | null; role: string }

export const STAGES = ['lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk'] as const
export type Stage = (typeof STAGES)[number]
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const

export type Bucket = 'overdue' | 'today' | 'upcoming' | 'no_date'

/** Bucket in the phone's time zone. */
export function taskBucket(dueAt: string | null | undefined, now: Date = new Date()): Bucket {
  if (!dueAt) return 'no_date'
  const due = new Date(dueAt).getTime()
  if (Number.isNaN(due)) return 'no_date'
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
  if (due < now.getTime()) return 'overdue'
  if (due < endOfToday) return 'today'
  return 'upcoming'
}

const RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 }
export function compareTasks(a: CrmTask, b: CrmTask): number {
  const da = a.due_at ? new Date(a.due_at).getTime() : Infinity
  const db = b.due_at ? new Date(b.due_at).getTime() : Infinity
  if (da !== db) return da - db
  return (RANK[a.priority] ?? 2) - (RANK[b.priority] ?? 2)
}

export type Preset = 'in_1h' | 'today_eve' | 'tomorrow' | 'in_3_days' | 'next_week'

/** "Today 18:00" is offered until then only. */
export const eveningAhead = (now: Date = new Date()) => now.getHours() < 18

/** Quick picks for due dates and reminders (local time). */
export function presetTime(p: Preset, now: Date = new Date()): Date {
  const at = (days: number, h: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, h, 0, 0, 0)
  switch (p) {
    case 'in_1h': return new Date(now.getTime() + 3600_000)
    case 'today_eve': return at(0, 18)
    case 'tomorrow': return at(1, 9)
    case 'in_3_days': return at(3, 9)
    case 'next_week': return at(7, 9)
  }
}

export const scoreBand = (s: number): 'cold' | 'warm' | 'hot' => (s >= 60 ? 'hot' : s >= 30 ? 'warm' : 'cold')

const MENTION_RE = /@\[([^\]\n]{1,80})\]\(([0-9a-f-]{36})\)/gi
/** Note text with @[Name](id) mentions shown as "@Name". */
export const noteText = (body: string) => String(body || '').replace(MENTION_RE, (_m, name) => `@${name}`)

/** Create a reminder task for a customer / conversation. */
export function createReminder(p: { at: Date; title: string; contactId: string; conversationId?: string | null }) {
  return api('/api/crm/tasks', {
    method: 'POST',
    body: { title: p.title, kind: 'reminder', due_at: p.at.toISOString(), remind_at: p.at.toISOString(), contact_id: p.contactId, conversation_id: p.conversationId || null },
  })
}

/** CRM-specific error codes → i18n keys (null: use the generic error text). */
export function crmErrorKey(e: unknown): 'crm_plan_locked' | 'crm_not_ready' | null {
  if (!(e instanceof ApiError)) return null
  if (e.code === 'plan_feature') return 'crm_plan_locked'
  if (e.code === 'crm_not_migrated') return 'crm_not_ready'
  return null
}
