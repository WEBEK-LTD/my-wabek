// Small helpers for the /api/delivery routes. Server-side only.
import type { NextApiRequest, NextApiResponse } from 'next'
import { rateLimitAsync } from '@/lib/middleware'
import { dayKey, isDateKey } from './core'

/* eslint-disable @typescript-eslint/no-explicit-any */
export function body(req: NextApiRequest): Record<string, any> {
  const b = req.body
  if (b && typeof b === 'object' && !Array.isArray(b)) return b
  if (typeof b === 'string') { try { const o = JSON.parse(b); return o && typeof o === 'object' ? o : {} } catch { return {} } }
  return {}
}

export const q = (req: NextApiRequest, k: string): string => {
  const v = req.query[k]
  return (Array.isArray(v) ? v[0] : v || '').toString()
}

export function allow(req: NextApiRequest, res: NextApiResponse, methods: string[]): boolean {
  if (methods.includes(String(req.method))) return true
  res.setHeader('Allow', methods.join(', '))
  res.status(405).json({ error: 'Method not allowed' })
  return false
}

/** ?date=YYYY-MM-DD or today in the account's time zone. */
export const dateParam = (v: unknown, tz: string) => (isDateKey(v) ? (v as string) : dayKey(Date.now(), tz))

/** Public token endpoints (courier link, tracking page). */
export const publicLimiter = rateLimitAsync({ maxRequests: 120, windowMs: 60_000 })

/** Proof photos come as base64 JSON. */
export const PROOF_BODY = { api: { bodyParser: { sizeLimit: '9mb' } } }
