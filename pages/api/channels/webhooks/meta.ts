import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { safeEqual } from '@/lib/security'
import { verifyMetaSignature } from '@/lib/whatsapp'
import { platformKey, platformKeys } from '@/lib/platform-keys'
import { readRawBody, withTimeout } from '@/lib/raw-body'
import { parseMetaWebhook } from '@/lib/channels/core'
import { applyMetaReceipt, askAgain, handleChannelInbound, metaAccounts } from '@/lib/channels/server'

// Webhook of the platform's Meta app for the `page` (Messenger) and
// `instagram` objects (Instagram messaging). Separate from the WhatsApp
// webhook (/api/whatsapp/webhook, object whatsapp_business_account).
//   GET  hub.challenge verification (META_CHANNELS_VERIFY_TOKEN, else WHATSAPP_WEBHOOK_VERIFY_TOKEN)
//   POST signed with X-Hub-Signature-256 (META_APP_SECRET / META_CHANNELS_APP_SECRET) — unsigned or
//        wrongly signed deliveries are rejected. A message that could not be stored is answered with
//        an error: Meta sends the delivery again (what was stored is then recognised).
export const config = { api: { bodyParser: false } }

const BUDGET_MS = 8000

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    const k = await platformKeys(['META_CHANNELS_VERIFY_TOKEN', 'WHATSAPP_WEBHOOK_VERIFY_TOKEN'] as const)
    const verify = k.META_CHANNELS_VERIFY_TOKEN || k.WHATSAPP_WEBHOOK_VERIFY_TOKEN
    const q = req.query
    if (q['hub.mode'] === 'subscribe' && verify && safeEqual(String(q['hub.verify_token'] || ''), verify)) {
      return res.status(200).send(String(q['hub.challenge'] || ''))
    }
    return res.status(403).json({ error: 'Forbidden' })
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  let raw: Buffer
  try { raw = await readRawBody(req, 5 * 1024 * 1024) } catch { return res.status(413).json({ error: 'Payload too large' }) }
  // A separate channels app signs with its own secret; the shared one with META_APP_SECRET(S).
  const own = await platformKey('META_CHANNELS_APP_SECRET')
  let sig: 'valid' | 'invalid' | 'unconfigured' = await verifyMetaSignature(raw, req.headers['x-hub-signature-256'])
  if (sig !== 'valid' && own) {
    const { createHmac } = await import('crypto')
    const header = String(req.headers['x-hub-signature-256'] || '')
    sig = header.startsWith('sha256=') && safeEqual(header.slice(7).toLowerCase(), createHmac('sha256', own).update(raw).digest('hex')) ? 'valid' : 'invalid'
  }
  if (sig !== 'valid') {
    console.error(`[channels/meta] rejected webhook: signature ${sig}`)
    return res.status(sig === 'unconfigured' ? 503 : 401).json({ error: 'Invalid signature' })
  }

  let body: unknown
  try { body = JSON.parse(raw.toString('utf8') || '{}') } catch { return res.status(400).json({ error: 'Invalid JSON' }) }
  const { channel, messages, statuses } = parseMetaWebhook(body)
  if (!channel) return res.status(200).json({ status: 'ignored' })

  let again = false
  const work = (async () => {
    const db = supabaseAdmin()
    const cache = new Map<string, Awaited<ReturnType<typeof metaAccounts>>>()
    const account = async (id: string) => {
      if (!cache.has(id)) cache.set(id, await metaAccounts(db, channel, id))
      return cache.get(id) || null
    }
    for (const m of messages) {
      try {
        const acc = await account(m.accountExternalId)
        if (acc && askAgain(await handleChannelInbound(acc, m), m)) again = true
      } catch (e) {
        console.error('[channels/meta] message error:', (e as Error)?.message)
        again = again || askAgain('failed', m)
      }
    }
    for (const s of statuses) {
      try {
        const acc = await account(s.accountExternalId)
        if (acc) await applyMetaReceipt(acc, s)
      } catch (e) { console.error('[channels/meta] status error:', (e as Error)?.message) }
    }
    return true
  })()
  const done = await withTimeout(work, BUDGET_MS, false)
  if (!done) {
    console.warn('[channels/meta] processing exceeded the budget')
    again = again || messages.some(m => askAgain('failed', m))
  }
  if (again) return res.status(503).json({ error: 'Not stored yet, send again' })
  return res.status(200).json({ status: 'ok' })
}
