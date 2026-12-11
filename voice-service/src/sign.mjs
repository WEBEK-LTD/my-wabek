// Same scheme as lib/voice-video/service-auth.ts in the app:
//   x-vv-timestamp: unix seconds, x-vv-signature: hex HMAC-SHA256(secret, `${ts}.${body}`)
import { createHmac, timingSafeEqual } from 'node:crypto'

export const SIG_HEADER = 'x-vv-signature'
export const TS_HEADER = 'x-vv-timestamp'

export const signBody = (secret, ts, body) => createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')

export function verifyBody(secret, ts, body, sig, nowSec = Math.floor(Date.now() / 1000)) {
  const t = Number(ts)
  if (!secret || !Number.isFinite(t) || typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) return false
  if (Math.abs(nowSec - t) > 300) return false
  const want = Buffer.from(signBody(secret, t, body), 'hex')
  const got = Buffer.from(sig, 'hex')
  return want.length === got.length && timingSafeEqual(want, got)
}

export function signedHeaders(secret, body, nowSec = Math.floor(Date.now() / 1000)) {
  return { [TS_HEADER]: String(nowSec), [SIG_HEADER]: signBody(secret, nowSec, body), 'content-type': 'application/json' }
}
