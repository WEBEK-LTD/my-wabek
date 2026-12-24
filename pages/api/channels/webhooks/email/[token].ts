import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { readRawBody, withTimeout } from '@/lib/raw-body'
import { parseInboundEmail, postmarkFiles, verifyMailgunSignature, type EmailFile } from '@/lib/channels/core'
import { accountByToken, askAgain, handleChannelInbound, secretOf } from '@/lib/channels/server'
import { EMAIL_MAX_FILE_BYTES, EMAIL_MAX_TOTAL_BYTES, attachmentKind, selectEmailAttachments } from '@/lib/channels/email-attachments'

// Inbound email of one connected mailbox, posted by the account's email
// provider (the mailbox forwards / routes its mail there):
//   mailgun   Routes → forward("<this URL>")         (form; signature checked with the webhook signing key when set)
//   sendgrid  Inbound Parse (multipart/form-data)    (token in the URL is the secret)
//   postmark  Inbound webhook (JSON)                  (token in the URL is the secret)
// Attachments (multipart file parts for Mailgun / SendGrid, base64
// `Attachments` for Postmark) are kept within lib/channels/email-attachments
// limits and re-hosted on our media storage by handleChannelInbound.
export const config = { api: { bodyParser: false } }

/** Files beyond this are not even buffered (one byte over the cap marks them too large). */
const READ_CAP = EMAIL_MAX_FILE_BYTES + 1

async function parseBody(req: NextApiRequest): Promise<{ body: Record<string, unknown>; files: EmailFile[] }> {
  const ct = String(req.headers['content-type'] || '').toLowerCase()
  if (ct.startsWith('multipart/form-data')) {
    const Busboy = (await import('busboy')).default
    return new Promise((resolve, reject) => {
      const out: Record<string, unknown> = {}
      const files: EmailFile[] = []
      let buffered = 0
      const bb = Busboy({ headers: req.headers, limits: { files: 25, fileSize: READ_CAP } })
      bb.on('field', (name: string, value: string) => { out[name] = value })
      bb.on('file', (_name: string, stream: NodeJS.ReadableStream & { truncated?: boolean }, info: { filename?: string; mimeType?: string }) => {
        const chunks: Buffer[] = []
        let size = 0
        stream.on('data', (c: Buffer) => {
          size += c.length
          // Keep at most the total allowance in memory; the rest is only counted.
          if (buffered + c.length <= EMAIL_MAX_TOTAL_BYTES + READ_CAP) { chunks.push(c); buffered += c.length }
        })
        stream.on('end', () => {
          const data = Buffer.concat(chunks)
          files.push({ filename: info?.filename || null, mime: info?.mimeType || null, data: data.length === size ? data : Buffer.alloc(0), size })
        })
      })
      bb.on('close', () => resolve({ body: out, files }))
      bb.on('error', reject)
      req.pipe(bb)
    })
  }
  // Postmark posts attachments base64-encoded inside the JSON.
  const raw = (await readRawBody(req, 30 * 1024 * 1024)).toString('utf8')
  if (ct.includes('application/json')) {
    const body = JSON.parse(raw || '{}') as Record<string, unknown>
    return { body, files: postmarkFiles(body, EMAIL_MAX_FILE_BYTES) }
  }
  return { body: Object.fromEntries(new URLSearchParams(raw)), files: [] }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const acc = await accountByToken(db, String(req.query.token || ''))
  if (!acc || acc.channel !== 'email') return res.status(404).json({ error: 'Not found' })
  let body: Record<string, unknown>
  let files: EmailFile[]
  try { ({ body, files } = await parseBody(req)) } catch { return res.status(400).json({ error: 'Invalid body' }) }

  const provider = (['mailgun', 'sendgrid', 'postmark'].includes(String(acc.config.inbound_provider)) ? acc.config.inbound_provider : 'mailgun') as 'mailgun' | 'sendgrid' | 'postmark'
  if (provider === 'mailgun') {
    const key = secretOf(acc, 'inbound_signing_key')
    if (key && !verifyMailgunSignature(key, body.timestamp, body.token, body.signature)) return res.status(406).json({ error: 'Invalid signature' })
  }
  const msg = parseInboundEmail(provider, body)
  if (msg && files.length) {
    const { keep, skipped } = selectEmailAttachments(files)
    // A file over the in-memory allowance was counted but not buffered.
    for (const f of keep) if (f.data.length !== f.size) skipped.push({ filename: f.filename, reason: 'total_size' })
    msg.attachments = keep.filter(f => f.data.length === f.size)
      .map(f => ({ type: attachmentKind(f.mime), filename: f.filename || undefined, mime: f.mime, data: f.data, size: f.size, inline: f.inline }))
    msg.type = msg.attachments[0]?.type || 'text'
    if (skipped.length) msg.skippedAttachments = skipped
  }
  // Mail from the mailbox itself (loops, copies of our replies) is not a customer message.
  if (msg && msg.senderId !== String(acc.external_id).toLowerCase()) {
    const outcome = await withTimeout(handleChannelInbound(acc, msg).catch(e => { console.error('[channels/email]', (e as Error)?.message); return 'failed' as const }), 8000, 'failed' as const)
    if (askAgain(outcome, msg)) return res.status(503).json({ error: 'Not stored yet, send again' })
  }
  return res.status(200).json({ ok: true })
}
