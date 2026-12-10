// Request signing / webhook verification helpers for the payment providers,
// kept pure so they can be unit-tested against the providers' documented
// examples. Only node:crypto.
import { createHash, createHmac, timingSafeEqual } from 'crypto'

export const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(String(a || '').toLowerCase(), 'utf8')
  const y = Buffer.from(String(b || '').toLowerCase(), 'utf8')
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}

export function safeEqualStr(a: string, b: string): boolean {
  const x = Buffer.from(String(a || ''), 'utf8')
  const y = Buffer.from(String(b || ''), 'utf8')
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}

/** Amount with exactly two decimals ("100.00"), as Fawry / Tabby expect. */
export const twoDp = (n: number) => (Math.round(Number(n) * 100) / 100).toFixed(2)

// ── Paymob ───────────────────────────────────────────────────────────────────
// Transaction callback HMAC: SHA-512 (HMAC secret) over these fields of `obj`,
// concatenated in this exact order (Paymob "HMAC Calculation" docs).
export const PAYMOB_HMAC_FIELDS = [
  'amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id',
  'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner',
  'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success',
] as const

function pick(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)
}

export function paymobHmac(obj: unknown, hmacSecret: string): string {
  const concat = PAYMOB_HMAC_FIELDS.map(f => {
    const v = pick(obj, f)
    return v === undefined || v === null ? '' : String(v)
  }).join('')
  return createHmac('sha512', hmacSecret).update(concat, 'utf8').digest('hex')
}

// ── Fawry ────────────────────────────────────────────────────────────────────
/** Charge request signature: SHA-256(merchantCode + merchantRefNum + customerProfileId + paymentMethod + amount(2dp) + secureKey). */
export function fawryChargeSignature(p: { merchantCode: string; merchantRefNum: string; customerProfileId: string; paymentMethod: string; amount: number; secureKey: string }): string {
  return sha256Hex(`${p.merchantCode}${p.merchantRefNum}${p.customerProfileId}${p.paymentMethod}${twoDp(p.amount)}${p.secureKey}`)
}

/** Server notification V2 signature: SHA-256(fawryRefNumber + merchantRefNum + paymentAmount + orderAmount + orderStatus + paymentMethod + paymentRefrenceNumber + secureKey). */
export function fawryNotificationSignature(n: Record<string, unknown>, secureKey: string): string {
  const s = (k: string) => (n[k] === undefined || n[k] === null ? '' : String(n[k]))
  return sha256Hex(
    `${s('fawryRefNumber')}${s('merchantRefNumber')}${twoDp(Number(n.paymentAmount))}${twoDp(Number(n.orderAmount))}${s('orderStatus')}${s('paymentMethod')}${s('paymentRefrenceNumber')}${secureKey}`,
  )
}

// ── iyzico ───────────────────────────────────────────────────────────────────
/**
 * IYZWSv2 Authorization header: base64("apiKey:<key>&randomKey:<rnd>&signature:<hex>")
 * where signature = HMAC-SHA256(secretKey, randomKey + uriPath + requestBody).
 */
export function iyzicoAuthHeader(apiKey: string, secretKey: string, uriPath: string, body: string, randomKey: string): string {
  const signature = createHmac('sha256', secretKey).update(randomKey + uriPath + body, 'utf8').digest('hex')
  return 'IYZWSv2 ' + Buffer.from(`apiKey:${apiKey}&randomKey:${randomKey}&signature:${signature}`, 'utf8').toString('base64')
}

// ── Tamara ───────────────────────────────────────────────────────────────────
/** Verifies the HS256 JWT Tamara sends as ?tamaraToken= on notifications (signed with the notification token). */
export function verifyHs256Jwt(token: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): Record<string, unknown> | null {
  const parts = String(token || '').split('.')
  if (parts.length !== 3 || !secret) return null
  const [h, p, sig] = parts
  let header: { alg?: string }
  try { header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) } catch { return null }
  if (header.alg !== 'HS256') return null
  const expected = createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')
  if (!safeEqualStr(expected, sig)) return null
  try {
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>
    if (typeof payload.exp === 'number' && payload.exp < nowSec) return null
    return payload
  } catch { return null }
}
