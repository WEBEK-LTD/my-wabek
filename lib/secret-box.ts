// Encryption at rest for secrets stored in the database (server-side only).
//
// Used for the resellers' own Stripe secret key and webhook signing secret
// (reseller_profiles.own_stripe_secret_key / own_stripe_webhook_secret).
//
// Format:  enc:v1:<iv>:<tag>:<ciphertext>     (base64url parts)
// Cipher:  AES-256-GCM, 96-bit random IV, 128-bit tag. The additional
//          authenticated data (AAD) binds a value to its row and column
//          (e.g. "reseller_profiles:<userId>:own_stripe_secret_key"), so a
//          ciphertext copied into another row / column does not decrypt.
//
// Key:     RESELLER_SECRETS_KEY — 64 hex chars or base64/base64url of 32 bytes
//          (generate with `openssl rand -hex 32`); any other non-empty value is
//          hashed with SHA-256 into a 32-byte key.
//          When RESELLER_SECRETS_KEY is not set, the key is derived from the
//          JWT signing secret (lib/security.ts getJwtSecret):
//            HMAC-SHA256(jwtSecret, 'wabek-reseller-secrets-v1')
//          Rotating the JWT secret then makes stored values undecryptable
//          (resellers re-enter their keys) — set RESELLER_SECRETS_KEY in
//          production and keep it stable.
//
// Values that do not start with "enc:v1:" are legacy plaintext (stored before
// encryption existed): they are still readable, and the next save re-encrypts.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'crypto'
import { getJwtSecret } from './security'

const PREFIX = 'enc:v1:'
export const SECRETS_DERIVATION_LABEL = 'wabek-reseller-secrets-v1'

let _warnedDerived = false

function parseKey(raw: string): Buffer {
  const v = raw.trim()
  if (/^[0-9a-fA-F]{64}$/.test(v)) return Buffer.from(v, 'hex')
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(v)) {
    const b = Buffer.from(v.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    if (b.length === 32) return b
  }
  return createHash('sha256').update(v).digest()
}

/** The 32-byte encryption key, or null when neither RESELLER_SECRETS_KEY nor a JWT secret is set. */
export function secretsKey(): Buffer | null {
  const explicit = process.env.RESELLER_SECRETS_KEY
  if (explicit && explicit.trim()) return parseKey(explicit)
  const jwt = getJwtSecret()
  if (!jwt) return null
  if (!_warnedDerived) {
    _warnedDerived = true
    console.warn('[secret-box] RESELLER_SECRETS_KEY is not set — encrypting reseller secrets with a key derived from the JWT secret. Set RESELLER_SECRETS_KEY (openssl rand -hex 32).')
  }
  return createHmac('sha256', jwt).update(SECRETS_DERIVATION_LABEL).digest()
}

export function isEncrypted(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX)
}

const b64u = (b: Buffer) => b.toString('base64url')

/** Encrypts `plain`. Throws when no key is configured (never stores plaintext silently). */
export function encryptSecret(plain: string, aad: string, key: Buffer | null = secretsKey()): string {
  if (!key) throw new Error('No encryption key: set RESELLER_SECRETS_KEY (or JWT_SECRET)')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(aad, 'utf8'))
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return `${PREFIX}${b64u(iv)}:${b64u(cipher.getAuthTag())}:${b64u(ct)}`
}

/**
 * Decrypts a stored value. Legacy plaintext is returned as-is. Returns null
 * for empty input, a wrong key / AAD, or a corrupted value (never throws, never
 * logs the value).
 */
export function decryptSecret(stored: unknown, aad: string, key: Buffer | null = secretsKey()): string | null {
  if (typeof stored !== 'string' || !stored) return null
  if (!isEncrypted(stored)) return stored
  if (!key) return null
  const parts = stored.slice(PREFIX.length).split(':')
  if (parts.length !== 3) return null
  try {
    const [iv, tag, ct] = parts.map(p => Buffer.from(p, 'base64url'))
    if (iv.length !== 12 || tag.length !== 16) return null
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(Buffer.from(aad, 'utf8'))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
