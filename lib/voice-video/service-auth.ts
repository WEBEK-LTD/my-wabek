// Request signing between the app and the separate voice-service (pure).
//   x-vv-timestamp: unix seconds
//   x-vv-signature: hex HMAC-SHA256(VOICE_SERVICE_SECRET, `${timestamp}.${rawBody}`)
// Both directions use the same scheme; requests older than 5 minutes are refused.
import { createHmac, timingSafeEqual } from 'crypto'

export const SIG_HEADER = 'x-vv-signature'
export const TS_HEADER = 'x-vv-timestamp'
export const MAX_SKEW_SECONDS = 300

export function signBody(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
}

export function verifyBody(secret: string, timestamp: unknown, body: string, signature: unknown, nowSec = Math.floor(Date.now() / 1000)): boolean {
  const ts = Number(timestamp)
  if (!secret || !Number.isFinite(ts) || typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) return false
  if (Math.abs(nowSec - ts) > MAX_SKEW_SECONDS) return false
  const want = Buffer.from(signBody(secret, ts, body), 'hex')
  const got = Buffer.from(signature, 'hex')
  return want.length === got.length && timingSafeEqual(want, got)
}

export function signedHeaders(secret: string, body: string, nowSec = Math.floor(Date.now() / 1000)): Record<string, string> {
  return { [TS_HEADER]: String(nowSec), [SIG_HEADER]: signBody(secret, nowSec, body), 'content-type': 'application/json' }
}

/** Platform env of the separate service (not deployed by this repo). */
export function voiceServiceConfig(): { url: string; wsUrl: string; secret: string } | null {
  const url = (process.env.VOICE_SERVICE_URL || '').trim().replace(/\/+$/, '')
  const secret = (process.env.VOICE_SERVICE_SECRET || '').trim()
  if (!url || !secret || !/^https?:\/\//.test(url)) return null
  return { url, wsUrl: url.replace(/^http/, 'ws'), secret }
}
