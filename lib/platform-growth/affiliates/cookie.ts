// Affiliate first-touch cookie: signed value `<code>.<visitor>.<ms>.<mac>`.
// Server-only (node:crypto); pure, so it is unit-tested.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { CODE_RE } from './core'

export const AFF_COOKIE = 'wabek_aff'

export interface AffCookie { code: string; visitor: string; ts: number }

const VISITOR_RE = /^[A-Za-z0-9_-]{8,64}$/

const sig = (body: string, secret: string) => createHmac('sha256', `wabek-aff-v1:${secret}`).update(body).digest('base64url').slice(0, 32)

export function signAffCookie(c: AffCookie, secret: string): string {
  const body = `${c.code}.${c.visitor}.${Math.floor(c.ts)}`
  return `${body}.${sig(body, secret)}`
}

/** The cookie's content when the signature is valid and it is younger than `maxAgeDays`; null otherwise. */
export function verifyAffCookie(value: unknown, secret: string, maxAgeDays: number, now = Date.now()): AffCookie | null {
  if (typeof value !== 'string' || value.length > 200 || !secret) return null
  const parts = value.split('.')
  if (parts.length !== 4) return null
  const [code, visitor, tsRaw, mac] = parts
  if (!CODE_RE.test(code) || !VISITOR_RE.test(visitor) || !/^\d{10,14}$/.test(tsRaw)) return null
  const expected = sig(`${code}.${visitor}.${tsRaw}`, secret)
  const a = Buffer.from(mac), b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  const ts = Number(tsRaw)
  if (ts > now + 60_000 || now - ts > maxAgeDays * 86400_000) return null
  return { code, visitor, ts }
}

