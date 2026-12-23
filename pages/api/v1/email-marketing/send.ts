import type { NextApiRequest, NextApiResponse } from 'next'
import { findMemberContact, recordApiSend, v1DbError, v1EmailMarketing } from '@/lib/email-marketing/api-v1'
import { parseSingleSend, SINGLE_SEND_STATUS } from '@/lib/email-marketing/api-v1-core'
import { recordSingleSendFailure, sendMarketingEmail } from '@/lib/email-marketing/server'
import { normEmail } from '@/lib/channels/email-transport'
import { apiOutOfScope } from '@/lib/governance/scope'

// POST /api/v1/email-marketing/send — one marketing email to one recipient, through
// the account's own provider (lib/email-marketing/server.ts sendMarketingEmail):
// plan allow_email_marketing, sending settings (provider, company, postal address),
// suppression list and the monthly max_email_sends_month allowance shared with
// campaigns and journeys; branded layout with footer, unsubscribe link and
// List-Unsubscribe headers. Contacts who opted out or are blocked are refused.
// Body: { to | contact_id, subject, body, name?, language? }. Permission: send.
// Every refusal after authentication is also written to the message logs
// (email_mkt_single_sends status 'failed' + reason code, migration 388).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1EmailMarketing(req, res, { methods: ['POST'], permission: () => 'send' })
  if (!g) return
  const raw = g.body
  const rawTo = typeof raw.to === 'string' ? raw.to : typeof raw.email === 'string' ? raw.email : null
  const log = (code: string, email: string | null, extra: { subject?: string | null; contactId?: string | null; error?: string | null } = {}) =>
    recordSingleSendFailure(g.db, {
      ownerId: g.ownerId, source: 'api', apiKeyId: g.auth.keyId || null, email,
      subject: extra.subject ?? (typeof raw.subject === 'string' ? raw.subject : null), contactId: extra.contactId ?? null, code, error: extra.error ?? null,
    })
  const parsed = parseSingleSend(raw)
  if (!parsed.ok) {
    await log(parsed.code, rawTo)
    return res.status(400).json({ success: false, error: parsed.code, code: parsed.code })
  }
  const p = parsed.value
  let logEmail: string | null = p.to
  let logContact: string | null = p.contact_id
  const fail = async (code: string, detail?: string | null) => {
    await log(code === 'provider_error' && detail ? detail : code, logEmail, { subject: p.subject, contactId: logContact, error: detail || null })
    return res.status(SINGLE_SEND_STATUS[code] || 400).json({ success: false, error: code, code, ...(detail ? { detail } : {}) })
  }
  try {
    let email = p.to ? normEmail(p.to) : null
    if (p.to && !email) return fail('invalid_email')
    const contact = await findMemberContact(g.db, g.ownerId, p.contact_id ? { contact_id: p.contact_id } : { email: email! })
    if (contact) logContact = contact.id
    if (p.contact_id) {
      if (!contact || await apiOutOfScope(g.auth, 'contact', contact.id)) return fail('contact_not_found')
      email = normEmail(contact.email)
      logEmail = email || contact.email || null
      if (!email) return fail('no_email')
    }
    logEmail = email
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
