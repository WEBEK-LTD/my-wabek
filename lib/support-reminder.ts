// A customer who wrote to support and got no answer for a day: the admins are
// reminded, once a day, in one message for all waiting tickets.
import { supabaseAdmin } from './supabase'
import { insertCodedNotification } from './notification-codes'
import { renderEmail } from './email-templates'
import { appBaseUrl, sendEmail } from './email'

const WAIT_MS = 24 * 3600_000
const TOLD_KEY = 'job_told_support-waiting'

interface Line { ticket_id: string; sender_type: string; created_at: string }

/** Tickets whose customer has been waiting for a person for a day, longest first. An assistant's answer does not count. */
export function waitingTickets<T extends { id: string }>(tickets: T[], messages: Line[], now: number): { ticket: T; since: number }[] {
  const out: { ticket: T; since: number }[] = []
  for (const ticket of tickets) {
    const own = messages.filter(m => m.ticket_id === ticket.id && m.sender_type !== 'ai')
      .map(m => ({ admin: m.sender_type === 'admin', at: Date.parse(m.created_at) })).sort((a, b) => a.at - b.at)
    const answered = own.map(m => m.admin).lastIndexOf(true)
    const first = own[answered + 1] // the first message after the last answer
    if (first && now - first.at >= WAIT_MS) out.push({ ticket, since: first.at })
  }
  return out.sort((a, b) => a.since - b.since)
}

export async function remindUnansweredTickets(now = Date.now()): Promise<number> {
  const db = supabaseAdmin()
  const { data: told, error: toldErr } = await db.from('system_settings').select('value').eq('key', TOLD_KEY).maybeSingle()
  if (toldErr) throw new Error(toldErr.message)
  const last = Date.parse(String((told?.value as { at?: string } | null)?.at || ''))
  if (Number.isFinite(last) && now - last < WAIT_MS) return 0

  // "Open" = the customer wrote last; an answer makes the ticket "pending".
  const { data: tickets, error } = await db.from('support_tickets').select('id, ticket_number, subject')
    .eq('status', 'open').order('created_at').limit(200)
  if (error) throw new Error(error.message)
  if (!tickets?.length) return 0
  const { data: messages, error: msgErr } = await db.from('support_messages').select('ticket_id, sender_type, created_at')
    .in('ticket_id', tickets.map(t => t.id)).order('created_at', { ascending: false }).limit(1000)
  if (msgErr) throw new Error(msgErr.message)
  const waiting = waitingTickets(tickets, messages || [], now)
  if (!waiting.length) return 0

  // Noted first: without the note the admins would be reminded every hour.
  const { error: noteErr } = await db.from('system_settings')
    .upsert({ key: TOLD_KEY, value: { at: new Date(now).toISOString() }, updated_at: new Date(now).toISOString() }, { onConflict: 'key' })
  if (noteErr) throw new Error(noteErr.message)

  const shown = waiting.slice(0, 5).map(w => `#${w.ticket.ticket_number}`).join(', ')
  const params = { n: waiting.length, tickets: waiting.length > 5 ? `${shown} …` : shown, days: Math.floor((now - waiting[0].since) / WAIT_MS) }
  const title = 'Customers are waiting for a support answer'
  const body = `Tickets without an answer for more than 24 hours: ${params.n} (${params.tickets}). Longest wait in days: ${params.days}.`
  const { data: admins } = await db.from('users').select('id').eq('role', 'admin').eq('is_active', true).limit(20)
  await Promise.all((admins || []).map(a => insertCodedNotification({
    userId: a.id as string, type: 'warning', code: 'support_waiting', params, title, body, link: '/admin/support',
  })))
  try {
    const mail = await renderEmail('crm_alert', 'en', { name: 'WABEK team', alert_title: title, message: body, url: `${appBaseUrl()}/admin/support` })
    await sendEmail({ to: process.env.ADMIN_EMAIL || 'support@waabek.com', subject: mail.subject, html: mail.html, text: mail.text })
  } catch (e) {
    console.error('[support reminder] email failed:', (e as Error)?.message)
  }
  return waiting.length
}
