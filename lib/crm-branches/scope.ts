// Branch scope of a signed-in person (#98). Owners and team admins see every
// branch; a team member assigned to one or more branches (crm_branch_members)
// sees only rows of those branches; a member without any assignment keeps
// seeing everything (accounts that do not use branches are unchanged).
import { supabaseAdmin } from '@/lib/supabase'
import type { JWTPayload } from '@/lib/auth'
import { isMissingDbObject } from '@/lib/db-compat'

type DB = ReturnType<typeof supabaseAdmin>
/* eslint-disable @typescript-eslint/no-explicit-any */
type Q = any

/**
 * null = every branch; else the branch ids the person may see, the one they
 * joined first in front. null before migration 231; throws when it cannot be
 * read, so a limited person never gets every branch by accident.
 */
export async function branchScope(db: DB, ownerId: string, user: Pick<JWTPayload, 'actualUserId' | 'memberRole'>): Promise<string[] | null> {
  if (!user.actualUserId || user.memberRole === 'admin') return null
  const { data, error } = await db.from('crm_branch_members').select('branch_id').eq('user_id', ownerId).eq('member_id', user.actualUserId).order('created_at')
  if (error && !isMissingDbObject(error)) throw new Error(`Branches could not be checked: ${error.message}`)
  if (!data?.length) return null
  return Array.from(new Set(data.map(r => r.branch_id as string)))
}

/** Branches the person manages (role 'manager'); all for owners / admins (null). */
export async function managedBranches(db: DB, ownerId: string, user: Pick<JWTPayload, 'actualUserId' | 'memberRole'>): Promise<string[] | null> {
  if (!user.actualUserId || user.memberRole === 'admin') return null
  const { data } = await db.from('crm_branch_members').select('branch_id').eq('user_id', ownerId).eq('member_id', user.actualUserId).eq('role', 'manager')
  return (data || []).map(r => r.branch_id as string)
}

/**
 * Apply a scope and an optional explicit branch filter to a query on a table
 * with a branch_id column (`column` for embedded resources, e.g. 'contact.branch_id').
 * filter: a branch id, 'none' (rows without a branch) or null.
 * A filter outside the scope yields no rows.
 */
export function applyBranch<T extends Q>(q: T, scope: string[] | null, filter: string | null, column = 'branch_id'): T {
  let out: Q = q
  if (scope) out = out.in(column, scope.length ? scope : ['00000000-0000-0000-0000-000000000000'])
  if (filter === 'none') out = scope ? out.in(column, ['00000000-0000-0000-0000-000000000000']) : out.is(column, null)
  else if (filter) out = out.eq(column, filter)
  return out as T
}
