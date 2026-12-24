import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { govFail, isUuid, requireGov } from '@/lib/governance/server'
import { consentState, type ConsentRow } from '@/lib/governance/privacy-logic'
import { countContactData } from '@/lib/governance/dsr'

// GET /api/governance/privacy/contacts/:id → { contact, counts: { messages, deals, … }, consent: { marketing: {status, at}, … }, history }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_privacy_center', methods: ['GET'] })
  if (!c) return
  const id = req.query.id
  if (!isUuid(id)) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
  try {
    const db = supabaseAdmin()
    const { data: contact, error } = await db.from('contacts').select('id, name, phone, email, opted_out, created_at, lifecycle_stage').eq('user_id', c.ownerId).eq('id', id).maybeSingle()
    if (error) return govFail(res, 'privacy.contact', error)
    if (!contact) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    const [counts, { data: history }] = await Promise.all([
      countContactData(c.ownerId, id),
      db.from('consent_records').select('id, status, channel, purpose, source, text_shown, law, created_at').eq('user_id', c.ownerId).eq('contact_id', id).order('created_at', { ascending: false }).limit(100),
    ])
    return res.status(200).json({ contact, counts, consent: consentState((history || []) as ConsentRow[]), history: history || [] })
  } catch (e) {
    return govFail(res, 'privacy.contact', e)
  }
}
