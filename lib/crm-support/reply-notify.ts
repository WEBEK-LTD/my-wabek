// Customer reply on a portal ticket → the account owner and the ticket's
// assignee (crm/gaps #4): dashboard bell (translated code
// 'ticket_customer_reply') + the "crm_alert" email in each person's language.
// Server-only; never throws.
import { supabaseAdmin } from '@/lib/supabase'
import { teamAudience } from '@/lib/team-recipients'
import { notifyPerson, clip } from '@/lib/crm-automation/notify'
import { replyPreview, ticketReplyRecipients } from './reply-notify-core'

export async function notifyTicketCustomerReply(p: {
  ownerId: string
  ticket: { id: string; number: number | string; subject: string | null; assignee_id: string | null }
  contactId: string | null
  body: string
}): Promise<void> {
  try {
    const db = supabaseAdmin()
    let contact = ''
    if (p.contactId) {
      const { data } = await db.from('contacts').select('name, phone').eq('user_id', p.ownerId).eq('id', p.contactId).maybeSingle()
      contact = String(data?.name || data?.phone || '')
    }
    const audience = p.ticket.assignee_id && p.ticket.assignee_id !== p.ownerId
      ? await teamAudience(p.ownerId, 'support', null, [p.ticket.assignee_id])
      : null
    const to = ticketReplyRecipients({ ownerId: p.ownerId, assigneeId: p.ticket.assignee_id, allowedMembers: audience ? audience.allowed : null })
    const preview = replyPreview(p.body)
    const who = clip(contact || 'Customer', 80)
    const number = String(p.ticket.number)
    const subject = clip(p.ticket.subject || '', 120)
    await Promise.all(to.map(id => notifyPerson({
      ownerId: p.ownerId, to: id, channels: ['in_app', 'email'], code: 'ticket_customer_reply',
      params: { number, contact: who, preview },
      title: `Customer replied to ticket #${number}`, body: `${who}: ${preview}`,
      link: `/dashboard/tickets/${p.ticket.id}`,
      email: {
        title: {
          en: `Customer replied to ticket #${number}`, ar: `ردّ العميل على التذكرة رقم ${number}`,
          fr: `Le client a répondu au ticket n°${number}`, tr: `Müşteri #${number} numaralı talebi yanıtladı`,
        },
        message: {
          en: `${who} replied on the customer portal${subject ? ` (${subject})` : ''}: "${preview}"`,
          ar: `ردّ ${who} عبر بوابة العملاء${subject ? ` (${subject})` : ''}: "${preview}"`,
          fr: `${who} a répondu depuis le portail client${subject ? ` (${subject})` : ''} : « ${preview} »`,
          tr: `${who} müşteri portalından yanıt verdi${subject ? ` (${subject})` : ''}: "${preview}"`,
        },
      },
    })))
  } catch (e) {
    console.error('[crm-support] reply notify failed:', (e as Error)?.message)
  }
}
