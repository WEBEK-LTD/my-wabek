import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { bodyOf, govFail, isUuid, requireGov, str } from '@/lib/governance/server'
import { consentFilter, consentQuery } from '@/lib/governance/consent-query'
import { applyMarketingConsent, recordConsent } from '@/lib/governance/consent'
import { CONSENT_CHANNELS, CONSENT_PURPOSES, PRIVACY_LAWS } from '@/lib/governance/privacy-logic'
import { audit } from '@/lib/governance/audit'
import { requestIp } from '@/lib/governance/guard'

/**
 * GET  /api/governance/privacy/consent?status&channel&contact_id&phone&from&to&page&limit → { records, total, page, limit }
 * POST /api/governance/privacy/consent { contact_id | phone, status, channel?, purpose?, source?, text_shown?, law? } → { id, opted_out }
 *      Records consent captured outside WhatsApp (a signed form, a phone call…).
 *      Marketing consent also unsubscribes / subscribes the person; opted_out is the state afterwards.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_privacy_center', methods: ['GET', 'POST'] })
  if (!c) return
  try {
    if (req.method === 'GET') {
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1)
      const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 100)
      const { data, error, count } = await consentQuery(c.ownerId, await consentFilter(c.ownerId, req.query as Record<string, unknown>), '*, contact:contacts(id, name, phone)', true)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range((page - 1) * limit, page * limit - 1)
      if (error) return govFail(res, 'consent.list', error)
      return res.status(200).json({ records: data || [], total: count || 0, page, limit })
    }
    const b = bodyOf(req)
    if (b.status !== 'granted' && b.status !== 'withdrawn') return res.status(400).json({ error: 'Invalid status', code: 'invalid_status' })
    if (b.channel !== undefined && !(CONSENT_CHANNELS as readonly string[]).includes(String(b.channel))) return res.status(400).json({ error: 'Invalid channel', code: 'invalid_channel' })
    if (b.purpose !== undefined && !(CONSENT_PURPOSES as readonly string[]).includes(String(b.purpose))) return res.status(400).json({ error: 'Invalid purpose', code: 'invalid_purpose' })
    if (b.law !== undefined && b.law !== null && !(PRIVACY_LAWS as readonly string[]).includes(String(b.law))) return res.status(400).json({ error: 'Invalid law', code: 'invalid_law' })
    let contactId: string | null = null
    let phone = typeof b.phone === 'string' ? b.phone.replace(/\D/g, '') : ''
    if (b.contact_id !== undefined && b.contact_id !== null) {
      if (!isUuid(b.contact_id)) return res.status(400).json({ error: 'Invalid contact', code: 'invalid_contact' })
      const { data: ct } = await supabaseAdmin().from('contacts').select('id, phone').eq('user_id', c.ownerId).eq('id', b.contact_id).maybeSingle()
      if (!ct) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
      contactId = ct.id
      phone = String(ct.phone || '')
    } else if (phone.length < 6 || phone.length > 20) {
      return res.status(400).json({ error: 'Choose a contact or enter a phone number', code: 'invalid_contact' })
    }
    const applied = await applyMarketingConsent({ ownerId: c.ownerId, contactId, phone, status: b.status, purpose: String(b.purpose || 'marketing'), via: 'dashboard' })
    contactId = applied.contactId
    const id = await recordConsent({
      ownerId: c.ownerId, contactId, phone, status: b.status, channel: (b.channel as never) || 'in_person', purpose: (b.purpose as never) || 'marketing',
      source: str(b.source, 200), textShown: str(b.text_shown, 2000), law: (b.law as string) || null, recordedBy: c.actorId, ip: requestIp(req),
    }, { skipPlanCheck: true })
    if (!id) return res.status(503).json({ error: 'This feature is being set up. Try again shortly.', code: 'not_migrated' })
    await audit(req, c.user, { action: b.status === 'granted' ? 'grant' : 'withdraw', entity_type: 'consent', entity_id: contactId, summary: phone ? `…${phone.slice(-4)}` : null })
    return res.status(201).json({ id, opted_out: applied.optedOut })
  } catch (e) {
    return govFail(res, 'consent', e)
  }
}
