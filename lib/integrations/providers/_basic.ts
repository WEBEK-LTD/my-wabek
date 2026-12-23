import { createHash } from 'crypto'
import { str } from '../util'
// "Basic" Authorization header (works in Node >= 16 and browsers, no Buffer import).
export function basicAuth(user: string, pass: string): string {
  const raw = `${user}:${pass}`
  const bytes = new TextEncoder().encode(raw)
  let bin = ''
  bytes.forEach(b => { bin += String.fromCharCode(b) })
  return `Basic ${btoa(bin)}`
}

/** An account name for carriers and programs that tell none: the same for the same key, and not the key. */
export const keyId = (provider: string, key: unknown) => `${provider}:${createHash('sha256').update(`${provider}:${str(key).trim()}`).digest('hex').slice(0, 16)}`
