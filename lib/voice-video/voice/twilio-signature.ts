// X-Twilio-Signature validation (pure).
// https://www.twilio.com/docs/usage/webhooks/webhooks-security
//   signature = Base64(HMAC-SHA1(authToken, url + concat(sorted(key + value))))
// For POST form bodies every parameter is appended in key order; the URL is
// the full URL Twilio requested (scheme, host, path and query).
import { createHmac, timingSafeEqual } from 'crypto'

export function twilioSignature(authToken: string, url: string, params: Record<string, unknown>): string {
  const data = Object.keys(params).sort().reduce((acc, k) => {
    const v = params[k]
    if (Array.isArray(v)) return acc + v.map(x => k + String(x)).join('')
    return acc + k + (v === undefined || v === null ? '' : String(v))
  }, url)
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf-8')).digest('base64')
}

export function validTwilioSignature(authToken: string, signature: string | null | undefined, urls: string[], params: Record<string, unknown>): boolean {
  if (!authToken || !signature) return false
  const got = Buffer.from(signature)
  return urls.some(u => {
    const want = Buffer.from(twilioSignature(authToken, u, params))
    return want.length === got.length && timingSafeEqual(want, got)
  })
}
