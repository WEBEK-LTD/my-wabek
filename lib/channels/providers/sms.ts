// SMS through the account's own provider. Server-side only.
//
//   twilio   POST https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/Messages.json
//            (Basic AccountSid:AuthToken; From = number or MessagingServiceSid).
//            Inbound: the number's "A message comes in" webhook → our URL,
//            signed with X-Twilio-Signature (verified with the Auth Token).
//   infobip  POST https://{base}.api.infobip.com/sms/2/text/advanced
//            (Authorization: App <API key>). Strong MENA / Türkiye coverage,
//            alphanumeric sender ids. Inbound: "forward to URL" of the number
//            → our URL (unguessable token; Infobip does not sign it).
import axios from 'axios'

export interface TwilioCreds { account_sid: string; auth_token: string; from?: string; messaging_service_sid?: string }
export interface InfobipCreds { base_url: string; api_key: string; from: string }

export const TWILIO_SID_RE = /^AC[0-9a-f]{32}$/i
export const TWILIO_MSID_RE = /^MG[0-9a-f]{32}$/i
/** Infobip personal base URL, e.g. "xyz12.api.infobip.com". */
export const INFOBIP_HOST_RE = /^[a-z0-9-]{2,40}\.api\.infobip\.com$/i

export function infobipHost(raw: string): string | null {
  const h = String(raw || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase()
  return INFOBIP_HOST_RE.test(h) ? h : null
}

export async function twilioSend(c: TwilioCreds, to: string, body: string): Promise<string | null> {
  const form = new URLSearchParams({ To: `+${to.replace(/\D/g, '')}`, Body: body })
  if (c.messaging_service_sid) form.set('MessagingServiceSid', c.messaging_service_sid)
  else if (c.from) form.set('From', c.from.startsWith('+') || /[a-z]/i.test(c.from) ? c.from : `+${c.from}`)
  const { data } = await axios.post(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(c.account_sid)}/Messages.json`, form.toString(), {
    auth: { username: c.account_sid, password: c.auth_token },
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000,
  })
  return data?.sid ? String(data.sid) : null
}

/** Checks the credentials (GET the account resource). */
export async function twilioCheck(c: TwilioCreds): Promise<void> {
  await axios.get(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(c.account_sid)}.json`, {
    auth: { username: c.account_sid, password: c.auth_token }, timeout: 10000,
  })
}

export async function infobipSend(c: InfobipCreds, to: string, text: string): Promise<string | null> {
  const host = infobipHost(c.base_url)
  if (!host) throw new Error('invalid_base_url')
  const { data } = await axios.post(`https://${host}/sms/2/text/advanced`, {
    messages: [{ destinations: [{ to: to.replace(/\D/g, '') }], from: c.from, text }],
  }, { headers: { Authorization: `App ${c.api_key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, timeout: 15000 })
  const id = data?.messages?.[0]?.messageId
  return id ? String(id) : null
}

/** Checks the key (GET account balance). */
export async function infobipCheck(c: InfobipCreds): Promise<void> {
  const host = infobipHost(c.base_url)
  if (!host) throw new Error('invalid_base_url')
  // verify: account balance endpoint path for API-key auth
  await axios.get(`https://${host}/account/1/balance`, { headers: { Authorization: `App ${c.api_key}`, Accept: 'application/json' }, timeout: 10000 })
}

export function smsErrorText(e: unknown): string {
  const d = (e as { response?: { data?: any; status?: number } })?.response
  const msg = d?.data?.message || d?.data?.requestError?.serviceException?.text || (e as Error)?.message || 'error'
  return `${String(msg).slice(0, 250)}${d?.status ? ` (${d.status})` : ''}`
}
