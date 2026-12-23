// POST /api/v1/contracts — create a contract from a template and send the
// signing link on WhatsApp. Docs: content/docs/{en,ar}/api/contracts-create.md
import type { NextApiRequest, NextApiResponse } from 'next'
import { v1ContractsAuth } from '@/lib/crm-support/contracts-api'
import { contractSummary, createContract, sendContractLink } from '@/lib/crm-support/contracts'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await v1ContractsAuth(req, res, 'send')
  if (!auth) return
  let body: Record<string, unknown> = req.body
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = {} } }
  if (!body || typeof body !== 'object') body = {}
  if (!body.template_id && !body.body) return res.status(400).json({ error: 'template_id (or body + title) is required', code: 'template_required' })
  if (!body.phone && !body.contact_id) return res.status(400).json({ error: 'phone is required', code: 'phone_required' })
  try {
    const r = await createContract(auth.ownerId, auth.actorId, body, { access: auth.access })
    if (!r.ok) return res.status(r.status).json({ error: r.error, code: r.code, missing: r.missing })
    if (body.send === false) return res.status(201).json({ contract: contractSummary(r.contract) })
    const days = parseInt(String(body.expires_days || ''), 10)
    const s = await sendContractLink(r.contract, { actorId: auth.actorId || undefined, days: Number.isFinite(days) ? days : undefined })
    return res.status(201).json({ contract: contractSummary(s.contract), signing_url: s.link, delivered: s.delivered, delivery_error: s.error })
  } catch (e) {
    console.error('[v1:contracts] create failed:', e)
    return res.status(500).json({ error: 'Could not create the contract' })
  }
}
