'use strict'
const makeTrigger = require('./factory')

// One REST-hook trigger per WABEK event (lib/automation-hooks/catalog.ts TRIGGERS).
module.exports = [
  makeTrigger({ event: 'contact_created', noun: 'Contact', label: 'New Contact', description: 'Triggers when a contact is added (chat, API, import or form).',
    sample: { id: 'c0a8012e-0000-4000-8000-000000000001', contact_id: 'c0a8012e-0000-4000-8000-000000000001', phone: '966500000000', name: 'Sara', email: 'sara@example.com', tags: ['vip'], source: 'inbound_message' } }),
  makeTrigger({ event: 'message_received', noun: 'Message', label: 'Message Received', description: 'Triggers when a customer sends a WhatsApp message.',
    sample: { id: 'b3c1f6d0-0000-4000-8000-000000000002', message_id: 'wamid.HBg', from: '966500000000', name: 'Sara', message: 'Hello', type: 'text', contact_id: 'c0a8012e-0000-4000-8000-000000000001' } }),
  makeTrigger({ event: 'message_sent', noun: 'Message', label: 'Message Sent', description: 'Triggers when a message is sent from WABEK.',
    sample: { id: 'b3c1f6d0-0000-4000-8000-000000000003', to: '966500000000', message: 'Your order is ready', type: 'text' } }),
  makeTrigger({ event: 'opt_out', noun: 'Contact', label: 'Contact Unsubscribed', description: 'Triggers when a contact stops receiving messages.',
    sample: { id: 'opt-1', phone: '966500000000', contact_id: 'c0a8012e-0000-4000-8000-000000000001', opted_out: true, source: 'keyword' } }),
  makeTrigger({ event: 'opt_in', noun: 'Contact', label: 'Contact Subscribed Again', description: 'Triggers when a contact accepts messages again.',
    sample: { id: 'opt-2', phone: '966500000000', contact_id: 'c0a8012e-0000-4000-8000-000000000001', opted_out: false, source: 'keyword' } }),
  makeTrigger({ event: 'deal.created', noun: 'Deal', label: 'New Deal', description: 'Triggers when a deal is added to a pipeline.',
    sample: { id: 'd1', title: 'Website redesign', value: 1200, currency: 'SAR', status: 'open', stage_id: 's1', contact_id: null } }),
  makeTrigger({ event: 'deal.stage_changed', noun: 'Deal', label: 'Deal Stage Changed', description: 'Triggers when a deal moves to another stage.',
    sample: { id: 'd1', title: 'Website redesign', value: 1200, currency: 'SAR', status: 'open', from_stage__name: 'New', to_stage__name: 'Proposal' } }),
  makeTrigger({ event: 'deal.won', noun: 'Deal', label: 'Deal Won', description: 'Triggers when a deal is marked as won.',
    sample: { id: 'd1', title: 'Website redesign', value: 1200, currency: 'SAR', status: 'won' } }),
  makeTrigger({ event: 'deal.lost', noun: 'Deal', label: 'Deal Lost', description: 'Triggers when a deal is marked as lost.',
    sample: { id: 'd1', title: 'Website redesign', value: 1200, currency: 'SAR', status: 'lost', lost_reason: 'Budget' } }),
  makeTrigger({ event: 'order.paid', noun: 'Order', label: 'Order Paid', description: 'Triggers when an order is fully paid.',
    sample: { id: 'o1', number: 1042, customer_name: 'Sara', customer_phone: '966500000000', currency: 'SAR', total: 250, amount_paid: 250, payment_status: 'paid' } }),
  makeTrigger({ event: 'ticket.created', noun: 'Ticket', label: 'Ticket Created', description: 'Triggers when a support ticket is opened.',
    sample: { id: 't1', number: 87, subject: 'Order not delivered', priority: 'high', status: 'open', source: 'whatsapp' } }),
  makeTrigger({ event: 'appointment.booked', noun: 'Appointment', label: 'Appointment Booked', description: 'Triggers when an appointment is booked.',
    sample: { id: 'a1', customer_name: 'Sara', customer_phone: '966500000000', starts_at: '2026-12-20T09:00:00Z', ends_at: '2026-12-20T09:30:00Z', status: 'confirmed', source: 'booking_page' } }),
]
