// Small API helpers shared by the platform-growth endpoints.
import type { NextApiRequest, NextApiResponse } from 'next'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'

/** JSON error with a stable `code` the dashboard translates. */
export function fail(res: NextApiResponse, status: number, code: string, error: string, extra: Record<string, unknown> = {}) {
  res.status(status).json({ error, code, ...extra })
  return null
}

/** 405 unless the method is allowed (sets Allow). */
export function allowMethods(req: NextApiRequest, res: NextApiResponse, methods: string[]): boolean {
  if (methods.includes(String(req.method))) return true
  res.setHeader('Allow', methods.join(', '))
  res.status(405).json({ error: 'Method not allowed', code: 'method_not_allowed' })
  return false
}

/**
 * Database error → response: 503 `not_migrated` while a platform-growth table
 * is missing (migration 290–295 not applied yet), 500 otherwise.
 */
export function dbFail(res: NextApiResponse, label: string, error: { message?: string; code?: string } | null | undefined) {
  if (error && isMissingDbObject(error)) {
    warnMissingOnce(label, error)
    return fail(res, 503, 'not_migrated', 'This feature is being set up. Please try again later.')
  }
  console.error(`[platform-growth] ${label}:`, error?.message)
  return fail(res, 500, 'server_error', 'Something went wrong. Please try again.')
}

/** Positive integer query param with bounds. */
export function intParam(v: unknown, def: number, min: number, max: number): number {
  const n = parseInt(String(v ?? ''), 10)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, n))
}

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100
