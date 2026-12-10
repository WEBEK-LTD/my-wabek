// Public signing API (no login): the link token is the credential.
//   GET                          → contract to review (marks it viewed)
//   POST { action: 'otp' }       → send a one-time code to the signer's WhatsApp
//   POST { action: 'verify', code }
//   POST { action: 'sign', name, method: 'draw'|'type', signature?, typed?, consent: true }
//   POST { action: 'decline', reason? }
import type { NextApiRequest, NextApiResponse } from 'next'
import { getClientIp, hitRateLimit } from '@/lib/middleware'
import { parseSignaturePng } from '@/lib/crm-support/contracts-core'
import {
  declineContract, findByToken, markViewed, publicView, requestCode, requestMeta, signContract, verifyCode,
} from '@/lib/crm-support/contracts'

export const config = { api: { bodyParser: { sizeLimit: '1mb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  if (!(await hitRateLimit(`contract-public:${getClientIp(req)}`, 120, 600))) {
    res.setHeader('Retry-After', '600')
    return res.status(429).json({ error: 'Too many requests', code: 'rate_limited' })
  }
  let c
  try {
    c = await findByToken(req.query.token)
  } catch (e) {
    console.error('[sign] lookup failed:', e)
    return res.status(500).json({ error: 'Something went wrong', code: 'server_error' })
  }
  if (!c || c.status === 'void' || c.status === 'draft') return res.status(404).json({ error: 'This link is not valid', code: 'not_found' })
  const meta = requestMeta(req)

  try {
    if (req.method === 'GET') {
      c = await markViewed(c, meta)
      return res.status(200).json({ contract: await publicView(c) })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
    const action = String(body.action || '')
    let r: { ok: true } | { status: number; code: string }
    if (action === 'otp') r = await requestCode(c, meta)
    else if (action === 'verify') r = await verifyCode(c, body.code, meta)
    else if (action === 'decline') {
      const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 500) : null
      r = await declineContract(c, reason, meta)
    } else if (action === 'sign') {
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : ''
      if (name.length < 2) return res.status(400).json({ error: 'Enter your full name', code: 'name_required' })
      if (body.consent !== true) return res.status(400).json({ error: 'Consent is required', code: 'consent_required' })
      const method = body.method === 'type' ? 'type' : body.method === 'draw' ? 'draw' : null
      if (!method) return res.status(400).json({ error: 'Invalid signature', code: 'signature_required' })
      const png = method === 'draw' ? parseSignaturePng(body.signature) : null
      const typed = method === 'type' && typeof body.typed === 'string' ? body.typed.trim().slice(0, 120) : null
      if ((method === 'draw' && !png) || (method === 'type' && (!typed || typed.length < 2))) return res.status(400).json({ error: 'Invalid signature', code: 'signature_required' })
      r = await signContract(c, { name, method, png, typed }, meta)
    } else return res.status(400).json({ error: 'Unknown action', code: 'bad_action' })

    if ('status' in r) return res.status(r.status).json({ error: r.code, code: r.code })
    const fresh = await findByToken(req.query.token)
    return res.status(200).json({ ok: true, contract: fresh ? await publicView(fresh) : null })
  } catch (e) {
    console.error('[sign] action failed:', e)
    return res.status(500).json({ error: 'Something went wrong', code: 'server_error' })
  }
}
