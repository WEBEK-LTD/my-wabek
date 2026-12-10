// Server-only hashing helpers for the support / documents features.
import { createHash, randomBytes } from 'crypto'

/** SHA-256 hex of a string or bytes (document fingerprints, token storage). */
export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** URL-safe random token (only its SHA-256 is stored). */
export function newToken(bytes = 24): string {
  return randomBytes(bytes).toString('base64url')
}
