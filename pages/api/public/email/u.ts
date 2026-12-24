import type { NextApiRequest, NextApiResponse } from 'next'
import { verifyToken } from '@/lib/email-marketing/core'
import { trackKey, unsubscribe, unsubscribePageUrl } from '@/lib/email-marketing/server'

// List-Unsubscribe target.
//   POST (RFC 8058 one-click, body "List-Unsubscribe=One-Click") → unsubscribes, 200.
//   GET  → the unsubscribe page (a GET never unsubscribes: mail scanners prefetch links).
export const config = { api: { bodyParser: false } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  const raw = typeof req.query.t === 'string' ? req.query.t : ''
  if (req.method === 'GET') {
    res.writeHead(302, { Location: unsubscribePageUrl(raw) })
    return res.end()
  }
  if (req.method !== 'POST') return res.status(405).end()
  const t = verifyToken(raw, trackKey())
  if (!t) return res.status(400).json({ error: 'invalid_token' })
  try {
    const r = await unsubscribe(t)
    return r ? res.status(200).json({ ok: true }) : res.status(404).json({ error: 'not_found' })
  } catch (e) {
    // An error answer: the mail app tries again.
    console.error('[email-marketing] one-click unsubscribe:', (e as Error)?.message)
    return res.status(500).json({ error: 'error' })
  }
}
