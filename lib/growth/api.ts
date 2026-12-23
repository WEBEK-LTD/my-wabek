// Shared guard for the /api/growth/* dashboard routes: signed-in owner or a
// team member with the "growth" section (view for reads, edit for writes),
// plus the plan feature of the route.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { requireGrowthFeature, type GrowthFeature, type GrowthPlan } from './plan'
import { isMissingDbObject } from '@/lib/db-compat'
import { accountCountryCode, typedPhone } from '@/lib/country-code'
import { normalizePhone, phoneProblem } from '@/lib/integrations/util'
import { supabaseAdmin } from '@/lib/supabase'
import { digits } from './core/loyalty-core'

export interface GrowthCtx { user: JWTPayload; ownerId: string; actorId: string; plan: GrowthPlan | null }

export async function growthGuard(req: NextApiRequest, res: NextApiResponse, opts: { feature?: GrowthFeature; write?: boolean } = {}): Promise<GrowthCtx | null> {
  const user = await requireMemberAccess(req, res, 'growth', opts.write === undefined ? {} : { write: opts.write })
  if (!user) return null
  let plan: GrowthPlan | null = null
  if (opts.feature) {
    plan = await requireGrowthFeature(res, user.userId, opts.feature)
    if (!plan) return null
  }
  return { user, ownerId: user.userId, actorId: user.actualUserId || user.userId, plan }
}

/** 500 with a stable shape; a missing table (migration not applied yet) is reported as such. */
export function dbFail(res: NextApiResponse, err: unknown, what: string) {
  if (isMissingDbObject(err)) return res.status(503).json({ error: 'This feature is being set up. Please try again shortly.', code: 'not_migrated' })
  console.error(`[growth] ${what}:`, (err as { message?: string })?.message || err)
  return res.status(500).json({ error: `Failed to ${what}` })
}

/** A number typed into a form → digits with the country code, '' when it cannot be one. A local number ("0100…") gets the account's country. */
export async function enteredPhone(ownerId: string, raw: unknown): Promise<string> {
  const d = digits(raw)
  return /^0[1-9]/.test(d) ? await typedPhone(supabaseAdmin(), ownerId, d) || '' : d.replace(/^00/, '')
}

/** The same for a list of numbers. */
export async function enteredPhones(ownerId: string, raw: unknown[]): Promise<string[]> {
  const all = raw.map(digits)
  const cc = all.some(d => /^0[1-9]/.test(d)) ? (await accountCountryCode(supabaseAdmin(), ownerId)) || undefined : undefined
  return all.map(d => (/^0[1-9]/.test(d) ? (phoneProblem(d, cc) ? '' : normalizePhone(d, cc) || '') : d.replace(/^00/, '')))
}

export const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** ?page= (from 1) and ?limit= of a list as a range. Without them the first 300 rows, which app 1.1.0 asks for. */
export function pageRange(req: NextApiRequest): [from: number, to: number] {
  const n = (v: unknown, max: number, fallback: number) => { const x = Math.floor(Number(v)); return x >= 1 ? Math.min(x, max) : fallback }
  const limit = n(req.query.limit, 300, 300), from = (n(req.query.page, 100_000, 1) - 1) * limit
  return [from, from + limit - 1]
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID_RE.test(v) ? v : null)
export const idParam = (req: NextApiRequest) => uuid(String(req.query.id || ''))
