// "We migrate you" service — server side: settings, plan gate, projects, events.
import type { NextApiResponse } from 'next'
import { supabaseAdmin } from '../supabase'
import { getUserPlanOrThrow } from '../middleware'
import { isMissingDbObject } from '../db-compat'
import { OPEN_STATUSES, normalizeChecklist, parseSettings, type ServiceSettings } from './service'

type Db = ReturnType<typeof supabaseAdmin>

export const SETTINGS_KEY = 'migration_service'

export async function loadSettings(db: Db = supabaseAdmin()): Promise<ServiceSettings> {
  const { data, error } = await db.from('system_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle()
  if (error && !isMissingDbObject(error)) throw error
  return parseSettings(data?.value)
}

export async function saveSettings(db: Db, s: ServiceSettings): Promise<void> {
  const { error } = await db.from('system_settings').upsert({ key: SETTINGS_KEY, value: s, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw error
}

/** Whether the account pays yearly right now (Stripe / Apple subscription rows). */
export async function hasAnnualPlan(db: Db, userId: string): Promise<boolean> {
  const { data, error } = await db.from('subscriptions').select('billing_cycle, status, current_period_end')
    .eq('user_id', userId).in('status', ['active', 'trialing']).eq('billing_cycle', 'yearly').limit(5)
  if (error) return false
  return (data || []).some(s => !s.current_period_end || Date.parse(s.current_period_end) > Date.now())
}

export interface Gate { allowed: boolean; max: number; open: number }

/** Plan's allow_migration_service + max_migration_projects (open projects; -1 = unlimited). */
export async function migrationGate(db: Db, userId: string): Promise<Gate> {
  const plan = await getUserPlanOrThrow(userId)
  const allowed = plan?.allow_migration_service === true
  const max = Number(plan?.max_migration_projects ?? 0)
  const { count, error } = await db.from('migration_projects').select('id', { count: 'exact', head: true }).eq('user_id', userId).in('status', OPEN_STATUSES)
  if (error) throw error
  return { allowed, max, open: count || 0 }
}

export const planError = (feature: string) => ({ error: 'Your plan does not include this feature', code: 'plan_feature_required', feature })

export async function addEvent(db: Db, e: { project_id: string; user_id: string | null; kind: 'status' | 'note' | 'checklist' | 'import'; status?: string | null; note?: string | null; internal?: boolean; actor: 'customer' | 'admin' | 'system'; actor_id?: string | null }): Promise<void> {
  const { error } = await db.from('migration_project_events').insert({ ...e, internal: !!e.internal })
  if (error) console.error('[migration] event insert failed:', error.message)
}

/** What the customer may see of a project (no internal note / IP hash / assignee id). */
export function customerView(p: Record<string, unknown>) {
  const { admin_note: _a, ip_hash: _i, assigned_to: _s, created_by: _c, ...rest } = p // eslint-disable-line @typescript-eslint/no-unused-vars
  return { ...rest, checklist: normalizeChecklist(p.checklist) }
}

/** Record that an import batch belongs to a migration project (best-effort; the project must be the account's). */
export async function linkImportToProject(db: Db, userId: string, projectId: string, jobId: string, source: string, n: number): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return
  const { data } = await db.from('migration_projects').select('id').eq('id', projectId).eq('user_id', userId).maybeSingle()
  if (!data) return
  await db.from('contact_import_jobs').update({ project_id: projectId }).eq('id', jobId).eq('user_id', userId)
  await addEvent(db, { project_id: projectId, user_id: userId, kind: 'import', note: `${source}:${n}`, actor: 'system' })
}

export function dbError(res: NextApiResponse, e: unknown, where: string) {
  if (isMissingDbObject(e)) return res.status(503).json({ error: 'Not available yet (database migration 321 pending).', code: 'not_migrated' })
  console.error(`[migration] ${where}:`, (e as Error)?.message || e)
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' })
}
