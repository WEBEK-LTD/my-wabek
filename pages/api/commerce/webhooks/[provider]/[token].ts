// POST /api/commerce/webhooks/:provider/:token — payment provider webhooks and
// browser callbacks (iyzico). The token identifies the account's provider keys;
// every event is verified by the provider adapter (signature / token / re-read).
import type { NextApiRequest, NextApiResponse } from 'next'
import { readRawBody } from '@/lib/raw-body'
import { handleWebhook } from '@/lib/commerce/payments'
import { appBaseUrl } from '@/lib/email'
import { rateLimitAsync } from '@/lib/middleware'

export const config = { api: { bodyParser: false } }
const limiter = rateLimitAsync({ maxRequests: 120, windowMs: 60 * 1000 })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await limiter(req, res))) return
  let raw: Buffer
  try { raw = await readRawBody(req, 1024 * 1024) } catch { return res.status(413).json({ error: 'Payload too large' }) }
  const provider = String(req.query.provider || '')
  const token = String(req.query.token || '')
  try {
    const r = await handleWebhook(provider, token, { method: 'POST', headers: req.headers, query: req.query, rawBody: raw })
    if (r.status !== 200) return res.status(r.status).json({ error: r.status === 401 ? 'Invalid signature' : 'Not found' })
    if (r.redirect) {
      res.setHeader('Location', `${appBaseUrl()}/pay/result?status=${r.redirect}${r.lang ? `&lang=${r.lang}` : ''}${r.paymentId ? `&p=${r.paymentId}` : ''}`)
      return res.status(303).end()
    }
    return res.status(200).json({ received: true })
  } catch (e) {
    console.error(`[commerce webhook] ${provider} failed:`, (e as Error)?.message)
    // 500 → the provider retries later (events are idempotent).
    return res.status(500).json({ error: 'processing failed' })
  }
}
