import type { NextApiRequest, NextApiResponse } from 'next'
import { findMemberContact, recordApiSend, v1DbError, v1EmailMarketing } from '@/lib/email-marketing/api-v1'
import { parseSingleSend, SINGLE_SEND_STATUS } from '@/lib/email-marketing/api-v1-core'
import { sendMarketingEmail } from '@/lib/email-marketing/server'
import { normEmail } from '@/lib/channels/email-transport'

// POST /api/v1/email-marketing/send — one marketing email to one recipient, through
// the account's own provider (lib/email-marketing/server.ts sendMarketingEmail):
// plan allow_email_marketing, sending settings (provider, company, postal address),
// suppression list and the monthly max_email_sends_month allowance shared with
// campaigns and journeys; branded layout with footer, unsubscribe link and
// List-Unsubscribe headers. Contacts who opted out or are blocked are refused.
// Body: { to | contact_id, subject, body, name?, language? }. Permission: send.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1EmailMarketing(req, res, { methods: ['POST'], permission: () => 'send' })
  if (!g) return
  const parsed = parseSingleSend(g.body)
  if (!parsed.ok) return res.status(400).json({ success: false, error: parsed.code, code: parsed.code })
  const p = parsed.value
  const fail = (code: string, detail?: string | null) =>
    res.status(SINGLE_SEND_STATUS[code] || 400).json({ success: false, error: code, code, ...(detail ? { detail } : {}) })
  try {
    let email = p.to ? normEmail(p.to) : null
    if (p.to && !email) return fail('invalid_email')
    const contact = await findMemberContact(g.db, g.ownerId, p.contact_id ? { contact_id: p.contact_id } : { email: email! })
    if (p.contact_id) {
      if (!contact) return fail('contact_not_found')
      email = normEmail(contact.email)
      if (!email) return fail('no_email')
    }
    if (contact && (contact.opted_out || contact.is_blocked)) return fail('opted_out')
    const name = p.name ?? contact?.name ?? null
    const r = await sendMarketingEmail(g.db, { ownerId: g.ownerId, email: email!, name, subject: p.subject, body: p.body, language: p.language })
    if (!r.ok) return fail(r.code, r.code === 'provider_error' ? r.error || null : null)
    let id: string | null = null
    try {
      id = await recordApiSend(g.db, { ownerId: g.ownerId, email: email!, name, contactId: contact?.id || null, providerMessageId: r.providerMessageId, subject: p.subject })
    } catch (e) {
      // The email went out; only the bookkeeping failed.
      console.error('[v1 email-marketing] recording the send failed:', (e as Error)?.message)
    }
    return res.status(200).json({ success: true, id, provider_message_id: r.providerMessageId, email })
  } catch (e) { return v1DbError(res, e, 'send') }
}
