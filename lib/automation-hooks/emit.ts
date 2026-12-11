// Zapier / Make trigger events raised by other CRM areas (one-line hooks in
// lib/commerce/orders.ts, lib/crm-support/tickets.ts, lib/appointments/server.ts).
// emitWebhookEvent returns at once when nobody subscribed (cached) and never
// rejects; these wrappers only shape the payload.
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import { appointmentPayload, orderPayload, ticketPayload } from './catalog'

type Row = object

export async function emitOrderPaid(userId: string, order: Row): Promise<void> {
  try { await emitWebhookEvent(userId, 'order.paid', orderPayload(order as Record<string, unknown>)) } catch { /* never breaks the payment */ }
}

export async function emitTicketCreated(userId: string, ticket: Row): Promise<void> {
  try { await emitWebhookEvent(userId, 'ticket.created', ticketPayload(ticket as Record<string, unknown>)) } catch { /* never breaks the ticket */ }
}

export async function emitAppointmentBooked(userId: string, appointment: Row): Promise<void> {
  try { await emitWebhookEvent(userId, 'appointment.booked', appointmentPayload(appointment as Record<string, unknown>)) } catch { /* never breaks the booking */ }
}
