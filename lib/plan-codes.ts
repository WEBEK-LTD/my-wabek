import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingDbObject } from './db-compat'

/**
 * The four standard plans have a fixed code (plans.code, migration 500): their
 * name is only a label and the admin may change it. Plans made by the admin have
 * no code.
 */
export type PlanCode = 'free' | 'starter' | 'pro' | 'business'
const CODES = new Set<string>(['free', 'starter', 'pro', 'business'])

type PlanLike = { code?: unknown; name?: unknown } | null | undefined

/** '' for a plan made by the admin. The name counts only where the code column was not read or does not exist yet. */
export function planCodeOf(plan: PlanLike): PlanCode | '' {
  if (!plan) return ''
  const v = String((plan.code === undefined ? plan.name : plan.code) || '').trim().toLowerCase()
  return CODES.has(v) ? v as PlanCode : ''
}

export interface PlanRef { id: string; name: string; code?: string | null; is_active?: boolean | null }

/** Every plan, without its limits. Throws when the database does not answer. */
export async function planRefs(db: SupabaseClient): Promise<PlanRef[]> {
  let { data, error } = await db.from('plans').select('id, name, code, is_active').order('id')
  if (error && isMissingDbObject(error)) ({ data, error } = await db.from('plans').select('id, name, is_active').order('id') as never)
  if (error) throw error
  return (data || []) as PlanRef[]
}

/** The plan with this code; an active one first. */
export function pickPlan(rows: PlanRef[], code: PlanCode): PlanRef | null {
  const hits = rows.filter(p => planCodeOf(p) === code)
  return hits.find(p => p.is_active !== false) || hits[0] || null
}

export async function planByCode(db: SupabaseClient, code: PlanCode): Promise<PlanRef | null> {
  return pickPlan(await planRefs(db), code)
}
