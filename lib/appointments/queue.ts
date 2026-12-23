// CRM scheduling — queue / turn system with QR (roadmap #76). Server-side.
//
// A customer scans the line's QR code (/queue/<line token>), leaves a name and
// WhatsApp number and gets today's next number. They become a contact, get
// their number on WhatsApp, then "N ahead of you" (line.notify_ahead), "you
// are next" and "it is your turn" as staff call tickets from the dashboard.
import { cleanPhone, dateKeyIn, queueStats, ticketLabel } from './core'
import { messageLang, pickInstance, publicUrl, sendCustomerText, waText } from './messaging'
import { storedForms } from '@/lib/integrations/util'
import { selectAll } from '@/lib/reports/server'
import type { KindMessage } from '@/lib/wa-message-kinds'
import { check, findOrCreateContact, loadSettings, type DB } from './server'

export interface LineRow {
  id: string; user_id: string; name: string; token: string; is_open: boolean; prefix: string
  avg_service_min: number; notify_ahead: number; welcome_text: string | null; created_at: string
}
export interface TicketRow {
  id: string; user_id: string; line_id: string; ticket_date: string; number: number
  customer_name: string | null; customer_phone: string | null; contact_id: string | null
  status: 'waiting' | 'called' | 'done' | 'skipped' | 'cancelled'; public_token: string
  notified_ahead: boolean; notified_next: boolean; called_at: string | null; finished_at: string | null; created_at: string
  message_sent_at?: string | null
}
/** `existing`: the phone already had an open number today. */
export type TakenTicket = TicketRow & { existing?: boolean }

export const ticketUrl = (t: Pick<TicketRow, 'public_token'>) => publicUrl(`/queue/t/${t.public_token}`)
export const lineUrl = (l: Pick<LineRow, 'token'>) => publicUrl(`/queue/${l.token}`)

export async function todaysTickets(db: DB, line: LineRow, tz: string): Promise<TicketRow[]> {
  const day = dateKeyIn(Date.now(), tz)
  return selectAll<TicketRow>(db.from('queue_tickets').select('*').eq('line_id', line.id).eq('ticket_date', day).order('number'))
}

async function nextNumber(db: DB, lineId: string, day: string): Promise<number> {
  const r = await db.rpc('queue_take_number', { p_line: lineId, p_date: day })
  if (!r.error && typeof r.data === 'number') return r.data
  const { data } = await db.from('queue_tickets').select('number').eq('line_id', lineId).eq('ticket_date', day).order('number', { ascending: false }).limit(1)
  return (((data?.[0] as { number?: number } | undefined)?.number) || 0) + 1
}

/** Takes a number (public QR page, or staff adding a walk-in). Same phone today → same ticket. */
export async function takeTicket(db: DB, line: LineRow, p: { name?: string | null; phone?: string | null; notify?: boolean }): Promise<TakenTicket> {
  const settings = await loadSettings(db, line.user_id)
  const day = dateKeyIn(Date.now(), settings.timezone)
  const phone = p.phone ? cleanPhone(p.phone) : null
  if (phone) {
    const { data: mine } = await db.from('queue_tickets').select('*').eq('line_id', line.id).eq('ticket_date', day)
      .in('customer_phone', storedForms(phone)).in('status', ['waiting', 'called']).limit(1)
    if (mine?.length) return { ...(mine[0] as TicketRow), existing: true }
  }
  const contactId = phone ? await findOrCreateContact(db, line.user_id, phone, p.name || null) : null
  let row: TicketRow | null = null
  for (let i = 0; i < 4 && !row; i++) {
    const number = await nextNumber(db, line.id, day)
    const r = await db.from('queue_tickets').insert({
      user_id: line.user_id, line_id: line.id, ticket_date: day, number,
      customer_name: p.name ? p.name.slice(0, 120) : null, customer_phone: phone, contact_id: contactId,
    }).select('*').single()
    if (!r.error) row = r.data as TicketRow
    else if ((r.error as { code?: string }).code !== '23505') check(r as { data: unknown; error: unknown })
  }
  if (!row) throw new Error('could not take a number')
  if (phone && p.notify !== false) {
    row = { ...row, message_sent_at: await sendNumber(db, line, row, settings.timezone) }
  }
  return row
}

/** Sends the number with its live link; returns when it was sent (null = it did not arrive). */
export async function sendNumber(db: DB, line: LineRow, t: TicketRow, tz: string): Promise<string | null> {
  const st = queueStats(await todaysTickets(db, line, tz), t.id, line.avg_service_min)
  if (!(await sendTicketMessage(db, line, t, 'queue_joined', { ahead: st.ahead, wait: st.waitMin }))) return null
  const at = new Date().toISOString()
  await db.from('queue_tickets').update({ message_sent_at: at }).eq('id', t.id)
  return at
}

async function sendTicketMessage(db: DB, line: LineRow, t: TicketRow, key: 'queue_joined' | 'queue_ahead' | 'queue_next' | 'queue_called', vars: Record<string, string | number> = {}) {
  if (!t.customer_phone) return false
  const settings = await loadSettings(db, line.user_id)
  const lang = await messageLang(db, line.user_id, settings.message_language)
  const instance = await pickInstance(db, line.user_id, settings.instance_id)
  const number = ticketLabel(line.prefix, t.number), name = t.customer_name || '-'
  const messageKind: KindMessage = key === 'queue_joined' ? { kind: 'queue_number', params: [name, number, line.name, ticketUrl(t)] }
    : key === 'queue_called' ? { kind: 'queue_turn', params: [name, number, line.name] }
    : { kind: 'queue_soon', params: [name, number, line.name, String(vars.ahead ?? 0)] }
  const r = await sendCustomerText({
    db, userId: line.user_id, instance, phone: t.customer_phone, contactId: t.contact_id, messageKind,
    text: waText(lang, key, { business: settings.business_name || line.name, line: line.name, ticket: number, link: ticketUrl(t), ...vars }),
  })
  return r.ok
}

/**
 * After the line moved: "you are next" to the first waiting ticket and
 * "N ahead of you" to the ticket exactly notify_ahead places back. Each
 * message is sent once per ticket.
 */
export async function notifyLine(db: DB, line: LineRow, tz: string): Promise<void> {
  const waiting = (await todaysTickets(db, line, tz)).filter(t => t.status === 'waiting')
  const first = waiting[0]
  if (first && !first.notified_next) {
    const upd = await db.from('queue_tickets').update({ notified_next: true, notified_ahead: true }).eq('id', first.id).eq('notified_next', false).select('id')
    if (upd.data?.length) await sendTicketMessage(db, line, first, 'queue_next')
  }
  if (line.notify_ahead > 1) {
    const t = waiting[line.notify_ahead]
    if (t && !t.notified_ahead) {
      const upd = await db.from('queue_tickets').update({ notified_ahead: true }).eq('id', t.id).eq('notified_ahead', false).select('id')
      if (upd.data?.length) await sendTicketMessage(db, line, t, 'queue_ahead', { ahead: line.notify_ahead })
    }
  }
}

/** Staff: finish the current ticket(s) and call the next waiting one. */
export async function callNext(db: DB, line: LineRow, tz: string, by: string | null): Promise<TicketRow | null> {
  const now = new Date().toISOString()
  const tickets = await todaysTickets(db, line, tz)
  const current = tickets.filter(t => t.status === 'called')
  if (current.length) await db.from('queue_tickets').update({ status: 'done', finished_at: now }).in('id', current.map(t => t.id))
  for (const t of tickets.filter(x => x.status === 'waiting')) {
    const upd = await db.from('queue_tickets').update({ status: 'called', called_at: now, called_by: by }).eq('id', t.id).eq('status', 'waiting').select('*')
    if (upd.data?.length) {
      const called = upd.data[0] as TicketRow
      await sendTicketMessage(db, line, called, 'queue_called')
      await notifyLine(db, line, tz)
      return called
    }
  }
  return null
}

export async function setTicketStatus(db: DB, line: LineRow, tz: string, ticketId: string, status: TicketRow['status'], by: string | null): Promise<TicketRow | null> {
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { status }
  if (status === 'called') { patch.called_at = now; patch.called_by = by }
  if (status === 'done' || status === 'skipped' || status === 'cancelled') patch.finished_at = now
  if (status === 'waiting') { patch.called_at = null; patch.finished_at = null }
  const r = await db.from('queue_tickets').update(patch).eq('id', ticketId).eq('line_id', line.id).select('*').maybeSingle()
  const t = check(r) as TicketRow | null
  // One number is served at a time: calling this one finishes the one before it.
  if (t && status === 'called') {
    await db.from('queue_tickets').update({ status: 'done', finished_at: now }).eq('line_id', line.id).eq('ticket_date', t.ticket_date).eq('status', 'called').neq('id', t.id)
  }
  if (t && status === 'called') await sendTicketMessage(db, line, t, 'queue_called')
  await notifyLine(db, line, tz)
  return t
}

/** The number being served: the one called last. */
export const nowServing = (tickets: TicketRow[]): TicketRow | null =>
  tickets.filter(t => t.status === 'called').sort((a, b) => String(b.called_at || '').localeCompare(String(a.called_at || '')) || b.number - a.number)[0] || null

/** Cron: numbers of a day that is over everywhere are closed. */
export async function closeOldTickets(db: DB, now = Date.now()): Promise<void> {
  const day = dateKeyIn(now - 12 * 3600_000, 'UTC')
  const at = new Date(now).toISOString()
  await db.from('queue_tickets').update({ status: 'done', finished_at: at }).eq('status', 'called').lt('ticket_date', day)
  await db.from('queue_tickets').update({ status: 'cancelled', finished_at: at }).eq('status', 'waiting').lt('ticket_date', day)
}

export function lineSummary(line: LineRow, tickets: TicketRow[]) {
  const waiting = tickets.filter(t => t.status === 'waiting')
  const done = tickets.filter(t => t.status === 'done')
  const served = done.filter(t => t.called_at && t.finished_at)
  const avg = served.length ? Math.round(served.reduce((n, t) => n + (Date.parse(t.finished_at!) - Date.parse(t.called_at!)), 0) / served.length / 60_000) : null
  return {
    waiting: waiting.length, served: done.length, skipped: tickets.filter(t => t.status === 'skipped').length,
    current: nowServing(tickets),
    avg_service_min: avg, est_wait_min: waiting.length * Math.max(1, line.avg_service_min),
  }
}
