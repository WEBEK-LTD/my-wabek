import type { NextApiRequest, NextApiResponse } from 'next'
import { requireGovApi } from '@/lib/governance/v1'
import { consentFilter, consentQuery } from '@/lib/governance/consent-query'
import { applyMarketingConsent, recordConsent } from '@/lib/governance/consent'
import { CONSENT_CHANNELS, CONSENT_PURPOSES, PRIVACY_LAWS } from '@/lib/governance/privacy-logic'
import { requestIp } from '@/lib/governance/guard'
import { bodyOf, str } from '@/lib/governance/server'
import { apiRecordAccess, customerRowsInAccess, CUSTOMER_NOT_OPEN, recipientOutOfScope } from '@/lib/governance/scope'
import { isApiPhone, phoneDigits } from '@/lib/api-params'

/**
 * GET  /api/v1/governance/consent?phone&contact_id&status&channel&from&to&limit(≤200)&offset   (contacts:read)
 *      → { records: [...], total }
 * POST /api/v1/governance/consent { phone, status: granted|withdrawn, channel?, purpose?, source?, text_shown?, law?, evidence? }  (contacts:write)
 *      → 201 { id, opted_out }   e.g. a web form's opt-in checkbox. Marketing consent also unsubscribes / subscribes the contact.
 */
const PUBLIC_COLS = 'id, contact_id, phone, status, channel, purpose, source, text_shown, law, created_at'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGovApi(req, res, { feature: 'allow_privacy_center', read: 'contacts:read', write: 'contacts:write', methods: ['GET', 'POST'] })
  if (!c) return
  if (req.method === 'GET') {
    const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 200)
    const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0)
    let filter: Awaited<ReturnType<typeof consentFilter>>
    try {
      filter = await consentFilter(c.ownerId, req.query as Record<string, unknown>)
    } catch {
      return res.status(500).json({ error: 'Something went wrong. Try again.' })
    }
    const { data, error, count } = await consentQuery(c.ownerId, filter, PUBLIC_COLS, true)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + limit - 1)
    if (error) return res.status(500).json({ error: 'Something went wrong. Try again.' })
    const access = await apiRecordAccess(c.auth)
    const records = await customerRowsInAccess(access, (data || []) as unknown as { contact_id: string | null; phone: string | null }[])
    return res.status(200).json({ records, total: access.limited ? records.length : count || 0, limit, offset })
  }
  const b = bodyOf(req)
  const phone = typeof b.phone === 'string' || typeof b.phone === 'number' ? phoneDigits(b.phone) : ''
  if (!isApiPhone(phone)) return res.status(400).json({ error: 'phone is required (international format)', code: 'invalid_phone' })
  if (b.status !== 'granted' && b.status !== 'withdrawn') return res.status(400).json({ error: 'status must be granted or withdrawn', code: 'invalid_status' })
  if (b.channel !== undefined && !(CONSENT_CHANNELS as readonly string[]).includes(String(b.channel))) return res.status(400).json({ error: 'Invalid channel', code: 'invalid_channel' })
  if (b.purpose !== undefined && !(CONSENT_PURPOSES as readonly string[]).includes(String(b.purpose))) return res.status(400).json({ error: 'Invalid purpose', code: 'invalid_purpose' })
  if (b.law !== undefined && !(PRIVACY_LAWS as readonly string[]).includes(String(b.law))) return res.status(400).json({ error: 'Invalid law', code: 'invalid_law' })
  if (await recipientOutOfScope(await apiRecordAccess(c.auth), { phone })) return res.status(400).json(CUSTOMER_NOT_OPEN)
  let ev: Record<string, unknown> | null = null
  if (b.evidence && typeof b.evidence === 'object' && !Array.isArray(b.evidence)) {
    const raw = JSON.stringify(b.evidence)
    if (raw.length > 4000) return res.status(400).json({ error: 'evidence is too large (max 4 KB)', code: 'invalid_evidence' })
    ev = JSON.parse(raw)
  }
  let applied: Awaited<ReturnType<typeof applyMarketingConsent>>
  try {
    applied = await applyMarketingConsent({ ownerId: c.ownerId, phone, status: b.status, purpose: String(b.purpose || 'marketing'), via: 'api' })
  } catch (e) {
    console.error('[v1:consent]', (e as Error)?.message)
    return res.status(500).json({ error: 'Something went wrong. Try again.' })
  }
  const id = await recordConsent({
    ownerId: c.ownerId, contactId: applied.contactId, phone, status: b.status, channel: (b.channel as never) || 'web', purpose: (b.purpose as never) || 'marketing',
    source: str(b.source, 200) || 'API', textShown: str(b.text_shown, 2000), law: (b.law as string) || null, evidence: ev, recordedBy: c.actorId, ip: requestIp(req),
  }, { skipPlanCheck: true })
  if (!id) return res.status(503).json({ error: 'This feature is being set up. Try again shortly.', code: 'not_migrated' })
  return res.status(201).json({ id, opted_out: applied.optedOut })
}
