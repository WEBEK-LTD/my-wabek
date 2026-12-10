// Small helpers shared by the /api/commerce routes. Server-side only.
import type { NextApiRequest, NextApiResponse } from 'next'
import { CommerceError } from './orders'
import { sendDbError } from './access'

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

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

/** Pagination from ?page=&limit= (1-based page, limit ≤ 100). */
export function page(req: NextApiRequest, def = 25): { from: number; to: number; limit: number; page: number } {
  const limit = Math.min(100, Math.max(1, parseInt(q(req, 'limit'), 10) || def))
  const p = Math.max(1, parseInt(q(req, 'page'), 10) || 1)
  return { from: (p - 1) * limit, to: p * limit - 1, limit, page: p }
}

/** Escapes a search term for PostgREST ilike filters inside .or(). */
export const likeTerm = (s: string) => s.replace(/[%_\\,()*"']/g, ' ').trim().slice(0, 80)

/** Maps thrown errors to responses (CommerceError → its status/code; DB errors → 500/503). */
export function sendError(res: NextApiResponse, e: unknown, where: string) {
  if (e instanceof CommerceError) return res.status(e.status).json({ error: e.message, code: e.code, ...e.extra })
  return sendDbError(res, e, where)
}
