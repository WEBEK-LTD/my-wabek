import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { bodyOf, govFail, isUuid, requireGov } from '@/lib/governance/server'
import { eraseContact, logPrivacyRequest } from '@/lib/governance/dsr'
import { eraseConfirmationOk } from '@/lib/governance/privacy-logic'
import { audit } from '@/lib/governance/audit'

/**
 * POST /api/governance/privacy/contacts/:id/erase { mode: 'erase' | 'anonymise', confirm: <last 4 digits of the phone> }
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
    const { data: ct } = await supabaseAdmin().from('contacts').select('phone').eq('user_id', c.ownerId).eq('id', id).maybeSingle()
    if (!ct) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    if (!eraseConfirmationOk(ct.phone, b.confirm)) return res.status(400).json({ error: 'Type the last 4 digits of the phone number to confirm', code: 'confirm_mismatch' })
    const r = await eraseContact(c.ownerId, id, mode)
    await logPrivacyRequest({ ownerId: c.ownerId, contactId: id, label: r.label, kind: mode, by: c.actorId })
    await audit(req, c.user, { action: mode, entity_type: 'privacy', entity_id: id, summary: `${mode} ${r.label}` })
    return res.status(200).json({ ok: true, label: r.label })
  } catch (e) {
    const status = (e as { status?: number })?.status
    if (status === 404) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    await logPrivacyRequest({ ownerId: c.ownerId, contactId: id, label: null, kind: mode, by: c.actorId, failed: true, details: { error: e instanceof Error ? e.message.slice(0, 200) : 'error' } })
    return govFail(res, 'privacy.erase', e)
  }
}
