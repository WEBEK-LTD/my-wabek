// What the phone bot can DO — each tool reuses an existing CRM area:
//   bookings → lib/appointments (free times + bookAppointment)
//   orders   → lib/commerce (createOrder)
//   leads    → lib/crm (createDeal), else a CRM task
//   handoff  → handled by the engine (forward / callback task)
// Tools are offered only when the number allows them AND the plan includes
// the area. Every function returns a short plain result for the AI.
import { planAccess as apptAccess, loadSettings as apptSettings, loadServices, loadStaff, availableSlots, bookAppointment } from '@/lib/appointments/server'
import { getCommerceAccess } from '@/lib/commerce/access'
import { createOrder } from '@/lib/commerce/orders'
import { getCrmLimits } from '@/lib/crm/plan'
import { createDeal } from '@/lib/crm/deals'
import { fmtWhen } from '@/lib/appointments/messaging'
import { addDays, dateKeyIn, isDateKey, localTimeIn, parseHHMM } from '@/lib/appointments/core'
import { ctext, type Lang } from '../texts'
import { typedPhone } from '@/lib/country-code'
import { findOrCreateContact, type DB } from '../server'

export interface ToolCtx {
  db: DB; ownerId: string; lang: Lang; contactId: string | null
  /** '' when the caller hides the number; filled in (with the contact) once they say one. */
  callerPhone: string
  /** Callers may be passed on to people. */
  canHandOff: boolean
  /** A task for the team with this request, when no deal can be made of it. */
  leadTask: (request: string) => Promise<boolean>
  number: { business_name: string | null; booking_service_id: string | null; can_book: boolean; can_take_orders: boolean; can_capture_leads: boolean }
}
export interface Effects { appointment_id?: string; order_id?: string; deal_id?: string; caller_name?: string; /** Said on the call: the number itself was hidden. */ caller_phone?: string; agreed: string[]; outcome?: 'booked' | 'order' | 'lead' }

type JsonSchema = Record<string, unknown>
export interface ToolDef { name: string; description: string; parameters: JsonSchema }

/** The caller says their number: keeps it, with its contact. False when it cannot be a phone number. */
export async function learnPhone(c: ToolCtx, fx: Effects, raw: unknown): Promise<boolean> {
  const p = await typedPhone(c.db, c.ownerId, raw)
  if (!p) return false
  c.callerPhone = fx.caller_phone = `+${p}`
  c.contactId = await findOrCreateContact(c.db, c.ownerId, p, fx.caller_name || null, null, { source: 'other', source_detail: { channel: 'phone_call' } }).catch(() => null)
  return true
}

const ASK_NUMBER = 'Ask for a phone number to reach the caller on, repeat it digit by digit, then call this tool again with customer_phone (with the country code if they said one).'

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export async function availableTools(c: ToolCtx): Promise<ToolDef[]> {
  const phone = c.callerPhone ? {} : { customer_phone: { type: 'string', description: 'The phone number the caller gave you (their own is hidden)' } }
  const tools: ToolDef[] = [
    ...(!c.canHandOff ? [] : [{ name: 'transfer_to_human', description: 'Connect the caller to a person on the team (or arrange a call back). Use when the caller asks for a person, is upset, or you cannot help.', parameters: { type: 'object', properties: { reason: { type: 'string' }, ...phone }, required: ['reason'] } }]),
    { name: 'end_call', description: 'End the call politely when the caller is done.', parameters: { type: 'object', properties: {} } },
  ]
  const [appt, commerce] = await Promise.all([
    c.number.can_book ? apptAccess(c.ownerId).catch(() => null) : null,
    c.number.can_take_orders ? getCommerceAccess(c.ownerId).catch(() => null) : null,
  ])
  if (appt?.appointments) {
    tools.push(
      { name: 'list_services', description: 'List the services that can be booked (id, name, duration, price).', parameters: { type: 'object', properties: {} } },
      { name: 'find_free_times', description: 'Free appointment start times for a service on a day.', parameters: { type: 'object', properties: { service_id: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD in the business time zone' }, around: { type: 'string', description: 'Time of day the caller prefers, HH:MM (24 hours): morning 09:00, afternoon 14:00, evening 18:00. The free times closest to it are returned.' } }, required: ['date'] } },
      { name: 'book_appointment', description: 'Book an appointment after the caller confirmed the service, the time and their name.', parameters: { type: 'object', properties: { service_id: { type: 'string' }, start: { type: 'string', description: 'ISO start time exactly as returned by find_free_times' }, customer_name: { type: 'string' }, ...phone }, required: ['start', 'customer_name'] } },
    )
  }
  if (commerce?.commerce) {
    tools.push(
      { name: 'search_products', description: 'Find products by name (id, name, price, in stock).', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
      { name: 'place_order', description: 'Place an order after the caller confirmed the items, quantities, their name and delivery address.', parameters: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { product_id: { type: 'string' }, quantity: { type: 'number' } }, required: ['product_id', 'quantity'] } }, customer_name: { type: 'string' }, address: { type: 'string' }, ...phone }, required: ['items', 'customer_name'] } },
    )
  }
  if (c.number.can_capture_leads) {
    tools.push({ name: 'save_lead', description: 'Save the caller as a sales lead with what they are interested in.', parameters: { type: 'object', properties: { customer_name: { type: 'string' }, interest: { type: 'string' }, details: { type: 'string' }, ...phone }, required: ['interest'] } })
  }
  return tools
}

const MAX_TIMES = 8

/** Up to 8 free times: the closest to the time asked for, else spread over the day. Says when the day has more. */
export function freeTimes(slots: { start: string }[], tz: string, around: string, spoken: (start: string) => string) {
  const minutes = (s: { start: string }) => parseHHMM(localTimeIn(Date.parse(s.start), tz).slice(11)) || 0
  const want = parseHHMM(around.padStart(5, '0'))
  const picked = slots.length <= MAX_TIMES ? slots
    : want !== null ? [...slots].sort((a, b) => Math.abs(minutes(a) - want) - Math.abs(minutes(b) - want)).slice(0, MAX_TIMES).sort((a, b) => a.start.localeCompare(b.start))
      : Array.from({ length: MAX_TIMES }, (_, i) => slots[Math.round(i * (slots.length - 1) / (MAX_TIMES - 1))])
  return {
    times: picked.map(s => ({ start: s.start, spoken: spoken(s.start) })),
    ...(picked.length < slots.length ? { more_times: true, note: 'The day has more free times: call again with "around" for another time of day.', last_free: spoken(slots[slots.length - 1].start) } : {}),
  }
}

export async function runTool(c: ToolCtx, fx: Effects, name: string, args: Record<string, unknown>): Promise<string> {
  try {
    if (['book_appointment', 'place_order', 'save_lead'].includes(name) && !c.callerPhone) {
      const said = str(args.customer_phone, 40)
      if (str(args.customer_name, 120)) fx.caller_name = str(args.customer_name, 120)
      if (!(said && await learnPhone(c, fx, said)) && !(name === 'save_lead' && said === 'none')) {
        return `${said ? 'That is not a complete phone number. ' : ''}${ASK_NUMBER}${name === 'save_lead' ? ' If the caller does not want to give one, pass "none".' : ''}`
      }
    }
    switch (name) {
      case 'list_services': {
        const services = (await loadServices(c.db, c.ownerId, { activeOnly: true })).slice(0, 12)
        if (!services.length) return 'No bookable services.'
        return JSON.stringify(services.map(s => ({ id: s.id, name: s.name, minutes: s.duration_min, price: Number(s.price) || 0 })))
      }
      case 'find_free_times': {
        const settings = await apptSettings(c.db, c.ownerId)
        const services = await loadServices(c.db, c.ownerId, { activeOnly: true })
        const service = services.find(s => s.id === (str(args.service_id) || c.number.booking_service_id)) || (services.length === 1 ? services[0] : null)
        if (!service) return 'Ask which service first (use list_services).'
        const date = isDateKey(args.date) ? String(args.date) : dateKeyIn(Date.now(), settings.timezone)
        const staff = await loadStaff(c.db, c.ownerId, { activeOnly: true })
        const days = await availableSlots(c.db, c.ownerId, settings, { service, staff, fromDate: date, days: 1 })
        let slots = days[0]?.slots || []
        let day = date
        if (!slots.length) { // next day with free times (up to a week)
          const next = await availableSlots(c.db, c.ownerId, settings, { service, staff, fromDate: addDays(date, 1), days: 7 })
          const d = next.find(x => x.slots.length)
          if (d) { slots = d.slots; day = d.date }
        }
        if (!slots.length) return `No free times for ${service.name} in the next week.`
        return JSON.stringify({ service_id: service.id, service: service.name, date: day, ...freeTimes(slots, settings.timezone, str(args.around, 5), start => fmtWhen(start, settings.timezone, c.lang)) })
      }
      case 'book_appointment': {
        const settings = await apptSettings(c.db, c.ownerId)
        const access = await apptAccess(c.ownerId)
        const services = await loadServices(c.db, c.ownerId, { activeOnly: true })
        const service = services.find(s => s.id === (str(args.service_id) || c.number.booking_service_id)) || (services.length === 1 ? services[0] : null)
        if (!service) return 'Unknown service.'
        const name = str(args.customer_name, 120)
        const r = await bookAppointment(c.db, c.ownerId, settings, access, { serviceId: service.id, startsAt: str(args.start, 40), name, phone: c.callerPhone, source: 'api', notes: 'Booked by the AI phone assistant', notify: true })
        if (!r.ok) return `Could not book: ${r.code}. Offer other times.`
        fx.appointment_id = r.appointment.id
        fx.outcome = 'booked'
        if (name) fx.caller_name = name
        fx.agreed.push(ctext(c.lang, 'agreed_booking', { service: service.name, when: fmtWhen(r.appointment.starts_at, settings.timezone, c.lang) }))
        return `Booked ${service.name} at ${fmtWhen(r.appointment.starts_at, settings.timezone, c.lang)}. ${r.notified?.ok ? 'The confirmation was sent on WhatsApp.' : 'Do not promise a WhatsApp message: none was sent.'}`
      }
      case 'search_products': {
        const q = str(args.query, 80).replace(/[%,()]/g, ' ').trim()
        if (!q) return 'Ask what they want.'
        const { data } = await c.db.from('commerce_products').select('id, name, price, currency, track_inventory, stock_qty, is_active')
          .eq('user_id', c.ownerId).eq('is_active', true).ilike('name', `%${q}%`).limit(6)
        if (!data?.length) return 'No matching product.'
        return JSON.stringify(data.map((p: any) => ({ id: p.id, name: p.name, price: Number(p.price), currency: p.currency, in_stock: !p.track_inventory || p.stock_qty > 0 })))
      }
      case 'place_order': {
        const items = (Array.isArray(args.items) ? args.items : []).slice(0, 20).map((i: any) => ({ product_id: str(i?.product_id, 40), quantity: Math.max(1, Math.min(999, Math.round(Number(i?.quantity) || 1))) })).filter(i => i.product_id)
        if (!items.length) return 'No items.'
        const name = str(args.customer_name, 120)
        const address = str(args.address, 400)
        const { order, items: rows } = await createOrder({
          userId: c.ownerId, contactId: c.contactId, customerName: name || null, customerPhone: c.callerPhone, items, source: 'voice',
          language: c.lang, notes: 'Taken by the AI phone assistant', address: address ? { text: address } : null, awaitAddress: false,
        })
        fx.order_id = order.id
        fx.outcome = 'order'
        if (name) fx.caller_name = name
        const list = rows.map(r => `${r.quantity} × ${r.name}`).join(', ')
        const total = `${Number(order.total).toFixed(2)} ${order.currency}`
        fx.agreed.push(ctext(c.lang, 'agreed_order', { number: order.number, items: list, total }))
        return `Order #${order.number} placed: ${list}. Total ${total}.`
      }
      case 'save_lead': {
        const name = str(args.customer_name, 120)
        const interest = str(args.interest, 200)
        const details = str(args.details, 1500)
        if (name) fx.caller_name = name
        if (fx.outcome === 'lead' && (fx.deal_id || fx.agreed.includes(ctext(c.lang, 'agreed_lead', { interest })))) return 'Already saved.'
        const crm = await getCrmLimits(c.ownerId).catch(() => null)
        if (crm?.allowCrm) {
          try {
            const deal = await createDeal(c.ownerId, null, {
              title: ctext(c.lang, 'deal_title', { name: name || c.callerPhone || ctext(c.lang, 'hidden_number') }).slice(0, 200), contact_id: c.contactId, notes: [interest, details].filter(Boolean).join('\n'),
            }, { source: 'voice' })
            fx.deal_id = deal.id
          } catch (e) { console.warn('[voice] lead deal failed:', (e as Error).message) }
        }
        // Without a deal (CRM not in the plan, or it failed) the request must still reach somebody.
        const task = !fx.deal_id && await c.leadTask([interest, details].filter(Boolean).join('\n'))
        if (!fx.deal_id && !task) return `It could not be saved. Apologise${c.canHandOff ? ' and offer to connect the caller to the team' : ' and ask the caller to call again later'}.`
        fx.outcome = fx.outcome || 'lead'
        if (interest) fx.agreed.push(ctext(c.lang, 'agreed_lead', { interest }))
        return c.callerPhone ? 'Saved. Tell the caller that somebody of the team will call them back.' : 'Saved, without a number: do not promise a call back.'
      }
      default: return 'Unknown tool.'
    }
  } catch (e) {
    console.error(`[voice] tool ${name} failed:`, (e as Error)?.message)
    return c.canHandOff ? 'That did not work. Apologise and offer to have the team call back.' : 'That did not work. Apologise.'
  }
}
