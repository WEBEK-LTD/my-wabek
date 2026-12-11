import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { readRawBody, withTimeout } from '@/lib/raw-body'
import { parseInboundEmail, verifyMailgunSignature } from '@/lib/channels/core'
import { accountByToken, handleChannelInbound, secretOf } from '@/lib/channels/server'

// Inbound email of one connected mailbox, posted by the account's email
// provider (the mailbox forwards / routes its mail there):
//   mailgun   Routes → forward("<this URL>")         (form; signature checked with the webhook signing key when set)
//   sendgrid  Inbound Parse (multipart/form-data)    (token in the URL is the secret)
//   postmark  Inbound webhook (JSON)                  (token in the URL is the secret)
export const config = { api: { bodyParser: false } }

async function parseBody(req: NextApiRequest): Promise<Record<string, unknown>> {
  const ct = String(req.headers['content-type'] || '').toLowerCase()
  if (ct.startsWith('multipart/form-data')) {
    const Busboy = (await import('busboy')).default
    return new Promise((resolve, reject) => {
      const out: Record<string, unknown> = {}
      const bb = Busboy({ headers: req.headers, limits: { files: 20, fileSize: 1 } })
      bb.on('field', (name: string, value: string) => { out[name] = value })
      bb.on('file', (_name: string, stream: NodeJS.ReadableStream) => { stream.resume() }) // attachments are not stored
      bb.on('close', () => resolve(out))
      bb.on('error', reject)
      req.pipe(bb)
    })
  }
  const raw = (await readRawBody(req, 5 * 1024 * 1024)).toString('utf8')
  if (ct.includes('application/json')) return JSON.parse(raw || '{}')
  return Object.fromEntries(new URLSearchParams(raw))
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const acc = await accountByToken(db, String(req.query.token || ''))
  if (!acc || acc.channel !== 'email') return res.status(404).json({ error: 'Not found' })
  let body: Record<string, unknown>
  try { body = await parseBody(req) } catch { return res.status(400).json({ error: 'Invalid body' }) }

  const provider = (['mailgun', 'sendgrid', 'postmark'].includes(String(acc.config.inbound_provider)) ? acc.config.inbound_provider : 'mailgun') as 'mailgun' | 'sendgrid' | 'postmark'
  if (provider === 'mailgun') {
    const key = secretOf(acc, 'inbound_signing_key')
    if (key && !verifyMailgunSignature(key, body.timestamp, body.token, body.signature)) return res.status(406).json({ error: 'Invalid signature' })
  }
  const msg = parseInboundEmail(provider, body)
  // Mail from the mailbox itself (loops, copies of our replies) is not a customer message.
  if (msg && msg.senderId !== String(acc.external_id).toLowerCase()) {
    await withTimeout(handleChannelInbound(acc, msg).catch(e => { console.error('[channels/email]', (e as Error)?.message); return 'failed' as const }), 8000, 'failed' as const)
  }
  return res.status(200).json({ ok: true })
}
