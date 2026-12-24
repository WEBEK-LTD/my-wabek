// Chrome extension — pure rules (no DB). Unit-tested in
// tests/extension-portal/extension-core.test.ts.
import { createHash, randomBytes, randomInt } from 'crypto'

// No 0/O, 1/I/L: easy to read off a screen and type.
export const PAIRING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const PAIRING_TTL_MS = 10 * 60_000
export const SESSION_TTL_DAYS = 90

/** "K7QX-4MZP" — 8 characters, ~39 bits, single use, 10 minutes. */
export function newPairingCode(): string {
  let s = ''
  for (let i = 0; i < 8; i++) s += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)]
  return `${s.slice(0, 4)}-${s.slice(4)}`
}

/** What the user typed → canonical "XXXX-XXXX", or null. Tolerates spaces, dashes and lower case. */
export function normalizePairingCode(v: unknown): string | null {
  const s = String(v ?? '').toUpperCase().replace(/[\s-]/g, '')
  if (!/^[A-Z0-9]{8}$/.test(s)) return null
  if ([...s].some(ch => !PAIRING_ALPHABET.includes(ch))) return null
  return `${s.slice(0, 4)}-${s.slice(4)}`
}

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex')
export const newExtensionToken = () => `wbx_${randomBytes(32).toString('base64url')}`
export const EXT_TOKEN_RE = /^wbx_[A-Za-z0-9_-]{40,60}$/

/** Bearer token of an extension request (only wbx_ tokens; dashboard JWTs are refused). */
export function extensionTokenFrom(header: unknown): string | null {
  const h = String(header ?? '')
  if (!h.startsWith('Bearer ')) return null
  const t = h.slice(7).trim()
  return EXT_TOKEN_RE.test(t) ? t : null
}

export interface StoredSession { user_id: string; actor_user_id: string; expires_at: string; revoked_at: string | null; token_version: number }

export type SessionState = 'ok' | 'revoked' | 'expired' | 'logged_out'

/**
 * A paired browser stays valid until revoked, expired, or until the person's
 * sessions were ended ("log out everywhere", password change: users.token_version).
 */
export function sessionState(s: StoredSession, userTokenVersion: number, now: number): SessionState {
  if (s.revoked_at) return 'revoked'
  const exp = Date.parse(s.expires_at)
  if (!Number.isFinite(exp) || exp <= now) return 'expired'
  if ((userTokenVersion || 0) > (s.token_version || 0)) return 'logged_out'
  return 'ok'
}

/** Paired-device limit: -1 = unlimited. */
export const underDeviceLimit = (limit: number, active: number) => limit < 0 || active < limit

/** A readable device label from a User-Agent ("Chrome 131 on Windows"). */
export function deviceLabel(ua: string): string {
  const browser = /Edg\/(\d+)/.exec(ua) ? `Edge ${/Edg\/(\d+)/.exec(ua)![1]}`
    : /OPR\/(\d+)/.exec(ua) ? `Opera ${/OPR\/(\d+)/.exec(ua)![1]}`
      : /Chrome\/(\d+)/.exec(ua) ? `Chrome ${/Chrome\/(\d+)/.exec(ua)![1]}` : 'Browser'
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} · ${os}` : browser
}

/**
 * Digits of a chat's number ("+966 50 123 4567" → "966501234567"); null when it is
 * not a phone. "00966…" means "+966…"; another leading 0 is a number without its
 * country code, which WhatsApp cannot reach and which would double the customer.
 */
export function chatPhone(v: unknown): string | null {
  let d = String(v ?? '').replace(/[^\d]/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  return /^[1-9]\d{7,14}$/.test(d) ? d : null
}
