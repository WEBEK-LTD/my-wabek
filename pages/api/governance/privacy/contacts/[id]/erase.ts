import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { bodyOf, govFail, isUuid, requireGov } from '@/lib/governance/server'
import { eraseContact, logPrivacyRequest } from '@/lib/governance/dsr'
import { eraseConfirmation, eraseConfirmationOk } from '@/lib/governance/privacy-logic'
import { audit } from '@/lib/governance/audit'

export const config = { maxDuration: 26 }

const CONFIRM = { phone: 'Type the last 4 digits of the phone number to confirm', name: 'Type the name of the customer to confirm', word: 'Type DELETE to confirm' }

/**
 * POST /api/governance/privacy/contacts/:id/erase { mode: 'erase' | 'anonymise', confirm }
 *   confirm: the last 4 digits of the phone; without a phone the name; without both DELETE
 *   → 200 { ok, label, areas: [{ key, deleted, cleaned }] } (cleaned: the record stays without personal data)
 *   → 500 erase_incomplete with the same list and `failed` where data is left: send it again to go on.
 * Owner / team admin only. Cannot be undone (no recycle-bin copy is kept).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_privacy_center', adminOnly: true, methods: ['POST'] })
  if (!c) return
  const id = req.query.id
  if (!isUuid(id)) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
  const b = bodyOf(req)
  const mode = b.mode === 'erase' ? 'erase' : b.mode === 'anonymise' ? 'anonymise' : null
  if (!mode) return res.status(400).json({ error: 'Invalid mode', code: 'invalid_mode' })
  try {
    const { data: ct, error } = await supabaseAdmin().from('contacts').select('phone, name').eq('user_id', c.ownerId).eq('id', id).maybeSingle()
    if (error) return govFail(res, 'privacy.erase', error)
    if (!ct) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    if (!eraseConfirmationOk(ct.phone, b.confirm, ct.name)) return res.status(400).json({ error: CONFIRM[eraseConfirmation(ct.phone, ct.name).kind], code: 'confirm_mismatch' })
    const { label, areas, errors } = await eraseContact(c.ownerId, id, mode)
    const failed = errors.length > 0
    if (failed) console.error('[governance:privacy.erase]', errors.join('; '))
    await logPrivacyRequest({ ownerId: c.ownerId, contactId: id, label, kind: mode, by: c.actorId, failed, details: { areas, ...(failed ? { error: errors.join('; ').slice(0, 500) } : {}) } })
    await audit(req, c.user, { action: mode, entity_type: 'privacy', entity_id: id, summary: `${mode} ${label}${failed ? ' (incomplete)' : ''}` })
    if (failed) return res.status(500).json({ error: 'Some of the data could not be removed. Send the request again to finish.', code: 'erase_incomplete', label, areas })
    return res.status(200).json({ ok: true, label, areas })
  } catch (e) {
    const status = (e as { status?: number })?.status
    if (status === 404) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    await logPrivacyRequest({ ownerId: c.ownerId, contactId: id, label: null, kind: mode, by: c.actorId, failed: true, details: { error: e instanceof Error ? e.message.slice(0, 200) : 'error' } })
    return govFail(res, 'privacy.erase', e)
  }
}
