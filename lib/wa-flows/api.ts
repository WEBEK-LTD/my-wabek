// Auth + errors for the dashboard routes (/api/wa-flows/*): the team section
// 'lead_capture' (view for reads, edit for writes) and the plan flag
// allow_wa_flows (Pro, Business).
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { requireOnboardingFeature, type OnboardingPlan } from '@/lib/onboarding/plan'
import { FlowError, type DB } from './server'

export interface FlowsCtx { user: JWTPayload; db: DB; ownerId: string; actorId: string; plan: OnboardingPlan }

export async function requireFlows(req: NextApiRequest, res: NextApiResponse, opts: { write?: boolean } = {}): Promise<FlowsCtx | null> {
  const user = await requireMemberAccess(req, res, 'lead_capture', opts)
  if (!user) return null
  const plan = await requireOnboardingFeature(res, user.userId, 'allow_wa_flows')
  if (!plan) return null
  return { user, db: supabaseAdmin(), ownerId: user.userId, actorId: user.actualUserId || user.userId, plan }
}

export function sendFlowError(res: NextApiResponse, e: unknown) {
  if (e instanceof FlowError) return res.status(e.status).json({ error: e.message, code: e.code, ...e.extra })
  console.error('[wa-flows] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong', code: 'unavailable' })
}

export const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
export const optText = (v: unknown, max: number): string | null | undefined => {
  if (v === undefined) return undefined
  if (v === null) return null
  const s = typeof v === 'string' ? v.trim().slice(0, max) : ''
  return s || null
}
