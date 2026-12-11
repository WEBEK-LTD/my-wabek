// Add-ons marketplace — webhook signatures and one-time install tokens.
// SERVER ONLY (node:crypto): never import this from a page or component.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// ── Webhook signatures ───────────────────────────────────────────────────────
export const SIGNATURE_HEADER = 'X-WABEK-Signature'
export const SIGNATURE_TOLERANCE_S = 300

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">` */
export function signPayload(secret: string, body: string, ts: number): string {
  const v1 = createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')
  return `t=${ts},v1=${v1}`
}

/** What a partner does on its side (also used by the tests). */
export function verifySignature(secret: string, header: string, body: string, nowS: number, toleranceS = SIGNATURE_TOLERANCE_S): boolean {
  const parts = Object.fromEntries(String(header || '').split(',').map(p => p.split('=', 2) as [string, string]))
  const ts = parseInt(parts.t, 10)
  if (!Number.isFinite(ts) || !parts.v1 || Math.abs(nowS - ts) > toleranceS) return false
  const expected = Buffer.from(signPayload(secret, body, ts).split('v1=')[1], 'hex')
  const got = Buffer.from(parts.v1, 'hex')
  return got.length === expected.length && timingSafeEqual(got, expected)
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('hex')}`
}

// ── One-time install tokens ──────────────────────────────────────────────────
export const INSTALL_TOKEN_TTL_MS = 10 * 60 * 1000
export const INSTALL_TOKEN_PREFIX = 'mkt_it_'

export function generateInstallToken(): string {
  return INSTALL_TOKEN_PREFIX + randomBytes(32).toString('base64url')
}

export function hashToken(token: string): string {
  return createHash('sha256').update(String(token)).digest('hex')
}

export function looksLikeInstallToken(t: unknown): t is string {
  return typeof t === 'string' && t.startsWith(INSTALL_TOKEN_PREFIX) && t.length >= 30 && t.length <= 120 && /^[A-Za-z0-9_-]+$/.test(t)
}

