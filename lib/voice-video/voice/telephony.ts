// Telephony providers — REST calls with the ACCOUNT's own credentials.
//
// Twilio Programmable Voice (https://www.twilio.com/docs/voice/api):
//   GET  /2010-04-01/Accounts/{Sid}.json                         key check
//   GET  /2010-04-01/Accounts/{Sid}/IncomingPhoneNumbers.json     find the number
//   POST /2010-04-01/Accounts/{Sid}/IncomingPhoneNumbers/{PN}.json VoiceUrl + StatusCallback
//   POST /2010-04-01/Accounts/{Sid}/Calls/{CallSid}/Recordings.json start recording
//   POST /2010-04-01/Accounts/{Sid}/Calls/{CallSid}.json          new TwiML (handoff from the stream)
//   GET  {RecordingUrl}.mp3                                       download (Basic auth)
// Vonage Voice API (https://developer.vonage.com/en/api/voice): application JWT
// (RS256, application private key) for REST; webhooks may be signed with the
// account's signature secret (HS256 JWT with payload_hash). verify: all Vonage fields.
import { createHash, randomUUID } from 'crypto'
import { SignJWT, importPKCS8, jwtVerify } from 'jose'

export const TWILIO_API = 'https://api.twilio.com/2010-04-01'
export const VONAGE_API = 'https://api.nexmo.com'

export interface TwilioCreds { account_sid: string; auth_token: string }
export interface VonageCreds { application_id: string; private_key: string; signature_secret?: string }

const basic = (c: TwilioCreds) => `Basic ${Buffer.from(`${c.account_sid}:${c.auth_token}`).toString('base64')}`
const form = (o: Record<string, string>) => new URLSearchParams(o).toString()

async function twilio(c: TwilioCreds, method: 'GET' | 'POST', path: string, body?: Record<string, string>, timeoutMs = 8000) {
  const r = await fetch(`${TWILIO_API}/Accounts/${encodeURIComponent(c.account_sid)}${path}`, {
    method,
    headers: { Authorization: basic(c), ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    body: body ? form(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  })
  const data = (await r.json().catch(() => ({}))) as Record<string, any>
  return { ok: r.ok, status: r.status, data }
}

export async function twilioCheck(c: TwilioCreds): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await twilio(c, 'GET', '.json')
    return r.ok ? { ok: true } : { ok: false, error: String(r.data?.message || r.status) }
  } catch (e) { return { ok: false, error: (e as Error).message } }
}

/** Points the Twilio number at our webhooks. Returns the number's SID. */
export async function twilioConfigureNumber(c: TwilioCreds, phone: string, urls: { voice: string; status: string }): Promise<{ ok: true; sid: string } | { ok: false; error: string }> {
  try {
    const found = await twilio(c, 'GET', `/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(phone)}`)
    if (!found.ok) return { ok: false, error: String(found.data?.message || found.status) }
    const sid = found.data?.incoming_phone_numbers?.[0]?.sid as string | undefined
    if (!sid) return { ok: false, error: 'number_not_in_account' }
    const upd = await twilio(c, 'POST', `/IncomingPhoneNumbers/${sid}.json`, {
      VoiceUrl: urls.voice, VoiceMethod: 'POST', StatusCallback: urls.status, StatusCallbackMethod: 'POST',
    })
    return upd.ok ? { ok: true, sid } : { ok: false, error: String(upd.data?.message || upd.status) }
  } catch (e) { return { ok: false, error: (e as Error).message } }
}

export async function twilioStartRecording(c: TwilioCreds, callSid: string, callbackUrl: string): Promise<boolean> {
  try {
    const r = await twilio(c, 'POST', `/Calls/${encodeURIComponent(callSid)}/Recordings.json`, {
      RecordingStatusCallback: callbackUrl, RecordingStatusCallbackMethod: 'POST', RecordingStatusCallbackEvent: 'completed', RecordingChannels: 'dual',
    }, 4000)
    return r.ok
  } catch { return false }
}

export async function twilioUpdateCall(c: TwilioCreds, callSid: string, twimlXml: string): Promise<boolean> {
  try { return (await twilio(c, 'POST', `/Calls/${encodeURIComponent(callSid)}.json`, { Twiml: twimlXml })).ok } catch { return false }
}

/** MP3 bytes of a recording (URL from the recording callback, without extension). */
export async function twilioDownloadRecording(c: TwilioCreds, recordingUrl: string): Promise<Buffer | null> {
  const u = recordingUrl.replace(/\.(json|mp3|wav)$/, '')
  if (!/^https:\/\/api\.twilio\.com\//.test(u)) return null
  try {
    const r = await fetch(`${u}.mp3`, { headers: { Authorization: basic(c) }, signal: AbortSignal.timeout(15000) })
    if (!r.ok) return null
    return Buffer.from(await r.arrayBuffer())
  } catch { return null }
}

// ── Vonage ───────────────────────────────────────────────────────────────────

export async function vonageJwt(c: VonageCreds, ttlSeconds = 300): Promise<string> {
  const key = await importPKCS8(c.private_key, 'RS256')
  return new SignJWT({ application_id: c.application_id })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).setIssuedAt().setExpirationTime(`${ttlSeconds}s`).setJti(randomUUID())
    .sign(key)
}

export async function vonageCheck(c: VonageCreds): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch(`${VONAGE_API}/v1/calls?page_size=1`, { headers: { Authorization: `Bearer ${await vonageJwt(c)}` }, signal: AbortSignal.timeout(8000) })
    if (r.ok) return { ok: true }
    const d = (await r.json().catch(() => ({}))) as Record<string, any>
    return { ok: false, error: String(d?.title || d?.error_title || r.status) }
  } catch (e) { return { ok: false, error: (e as Error).message } }
}

/** Replace the running call's NCCO (handoff from the real-time stream). */
export async function vonageTransfer(c: VonageCreds, uuid: string, ncco: unknown[]): Promise<boolean> {
  try {
    const r = await fetch(`${VONAGE_API}/v1/calls/${encodeURIComponent(uuid)}`, {
      method: 'PUT', headers: { Authorization: `Bearer ${await vonageJwt(c)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'transfer', destination: { type: 'ncco', ncco } }), signal: AbortSignal.timeout(8000),
    })
    return r.ok
  } catch { return false }
}

export async function vonageDownloadRecording(c: VonageCreds, url: string): Promise<Buffer | null> {
  if (!/^https:\/\/[a-z0-9.-]+\.(nexmo|vonage)\.com\//i.test(url)) return null
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${await vonageJwt(c)}` }, signal: AbortSignal.timeout(15000) })
    if (!r.ok) return null
    return Buffer.from(await r.arrayBuffer())
  } catch { return null }
}

/**
 * Signed webhook check: `Authorization: Bearer <HS256 JWT>` signed with the
 * account's signature secret; `payload_hash` = sha256(body) when there is a body.
 */
export async function vonageSignatureValid(secret: string, authorization: string | undefined, rawBody: string): Promise<boolean> {
  const token = (authorization || '').replace(/^Bearer\s+/i, '').trim()
  if (!secret || !token) return false
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ['HS256'] })
    if (rawBody && payload.payload_hash) return payload.payload_hash === createHash('sha256').update(rawBody).digest('hex')
    return true
  } catch { return false }
}
