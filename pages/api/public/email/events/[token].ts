import type { NextApiRequest, NextApiResponse } from 'next'
import { createPublicKey, createVerify } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { readRawBody } from '@/lib/raw-body'
import { safeFetch } from '@/lib/security'
import {
  mailgunSignatureOk, parseMailgunEvent, parseSendgridEvents, parseSesNotification, snsCertUrlOk, snsSignatureOk,
  snsSubscribeUrlOk, type ProviderEvent, type SnsMessage,
} from '@/lib/email-marketing/core'
import { applyProviderEvent, openSigningKey } from '@/lib/email-marketing/server'

// Provider event webhooks of ONE account (the token in the URL is unguessable,
// shown in Email marketing → Settings):
//   ?provider=sendgrid  SendGrid Event Webhook (JSON array; optional signed-webhook
//                       verification with the account's public key)
//   ?provider=mailgun   Mailgun webhooks (HMAC signature with the account's signing key — required)
//   ?provider=ses       Amazon SES → SNS topic → HTTPS subscription (SNS signature verified;
//                       SubscriptionConfirmation is confirmed automatically)
// Permanent bounces, complaints and unsubscribes go to the suppression list.
export const config = { api: { bodyParser: false } }

const certCache = new Map<string, { pem: string; exp: number }>()

async function snsCert(url: string): Promise<string | null> {
  const hit = certCache.get(url)
  if (hit && hit.exp > Date.now()) return hit.pem
  const r = await safeFetch(url, { httpsOnly: true, timeoutMs: 5000, maxBytes: 64 * 1024 })
  if (r.status !== 200) return null
  const pem = r.body.toString('utf8')
  if (!pem.includes('BEGIN CERTIFICATE')) return null
  certCache.set(url, { pem, exp: Date.now() + 6 * 3600 * 1000 })
  return pem
}

/** SendGrid signed event webhook: ECDSA P-256 over timestamp + raw body (base64 DER public key). */
function sendgridSignatureOk(publicKeyB64: string, signature: string, timestamp: string, raw: Buffer): boolean {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKeyB64.replace(/-----[^-]+-----|\s+/g, ''), 'base64'), format: 'der', type: 'spki' })
    const v = createVerify('sha256')
    v.update(timestamp)
    v.update(raw)
    return v.verify(key, Buffer.from(signature, 'base64'))
  } catch { return false }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const token = String(req.query.token || '')
  const provider = String(req.query.provider || '')
  if (!/^[0-9a-f]{48}$/.test(token) || !['sendgrid', 'mailgun', 'ses'].includes(provider)) return res.status(404).end()
  let raw: Buffer
  try { raw = await readRawBody(req, 2 * 1024 * 1024) } catch { return res.status(413).end() }
  const db = supabaseAdmin()
  const { data: s } = await db.from('email_mkt_settings').select('user_id, webhook_signing_key').eq('webhook_token', token).maybeSingle()
  if (!s) return res.status(404).end()
  let body: unknown
  try { body = JSON.parse(raw.toString('utf8')) } catch { return res.status(400).json({ error: 'invalid_json' }) }

  let events: ProviderEvent[] = []
  if (provider === 'sendgrid') {
    const key = openSigningKey(s)
    if (key) {
      const sig = String(req.headers['x-twilio-email-event-webhook-signature'] || '')
      const ts = String(req.headers['x-twilio-email-event-webhook-timestamp'] || '')
      if (!sig || !ts || !sendgridSignatureOk(key, sig, ts, raw)) return res.status(401).json({ error: 'bad_signature' })
    }
    events = parseSendgridEvents(body)
  } else if (provider === 'mailgun') {
    const key = openSigningKey(s)
    if (!key || !mailgunSignatureOk((body as { signature?: Record<string, unknown> })?.signature, key)) return res.status(401).json({ error: 'bad_signature' })
    const ev = parseMailgunEvent(body)
    if (ev) events = [ev]
  } else {
    const m = body as SnsMessage
    if (!m || typeof m !== 'object' || !snsCertUrlOk(m.SigningCertURL)) return res.status(400).json({ error: 'invalid_sns' })
    const pem = await snsCert(m.SigningCertURL).catch(() => null)
    if (!pem || !snsSignatureOk(m, pem)) return res.status(401).json({ error: 'bad_signature' })
    if (m.Type === 'SubscriptionConfirmation') {
      if (!snsSubscribeUrlOk(m.SubscribeURL)) return res.status(400).json({ error: 'invalid_subscribe_url' })
      const r = await safeFetch(m.SubscribeURL!, { httpsOnly: true, timeoutMs: 5000, maxBytes: 64 * 1024 }).catch(() => null)
      return res.status(r && r.status < 300 ? 200 : 502).json({ confirmed: !!r && r.status < 300 })
    }
    if (m.Type !== 'Notification') return res.status(200).json({ ok: true })
    try { events = parseSesNotification(JSON.parse(m.Message)) } catch { events = [] }
  }

  let applied = 0, failed = 0
  for (const ev of events.slice(0, 500)) {
    try { await applyProviderEvent(s.user_id, provider, ev); applied++ } catch (e) { failed++; console.error('[email-marketing] event:', (e as Error)?.message) }
  }
  // A complaint or bounce that was not stored: the provider sends its events again.
  if (failed) return res.status(500).json({ ok: false, applied })
  return res.status(200).json({ ok: true, applied })
}
