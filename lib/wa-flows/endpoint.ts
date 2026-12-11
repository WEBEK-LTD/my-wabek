// Booking flow endpoint — what to answer for one decrypted request. Pure: the
// data it needs (initial screen data, free times) is passed in, so the route
// (pages/api/wa-flows/endpoint/[id].ts) does the database work and the tests
// can run this directly.
//
// Decrypted request (data_api_version 3.0): // verify: field names
//   { version, action: 'ping' | 'INIT' | 'BACK' | 'data_exchange', screen, data, flow_token }
// Error notification from the client: { action: 'data_exchange'|…, data: { error, error_message } }
import { BOOKING_FIRST_SCREEN, BOOKING_TIME_SCREEN } from './flow-json'
import { flowText } from './texts'
import type { FlowLang } from './types'
import { slotId } from './mapping'

export interface BookingInitialData {
  services: { id: string; title: string; description?: string }[]
  min_date: string
  max_date: string
  unavailable_dates: string[]
}

export interface EndpointDeps {
  lang: FlowLang
  initialData: () => Promise<BookingInitialData>
  /** Free start times of a service on a business-time-zone day. */
  slots: (serviceId: string, date: string) => Promise<{ start: string; staff_id: string; label: string }[]>
  /** "Haircut · Tue 15 Dec" */
  summary: (serviceId: string, date: string) => Promise<string>
}

export type EndpointReply = { screen?: string; data: Record<string, unknown> }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
/** Max options in the time dropdown. // verify: Dropdown item limit (200) */
export const MAX_SLOT_OPTIONS = 100

/** Date picker values: "YYYY-MM-DD" (5.0+), older clients may send a ms timestamp. // verify: */
export function dateFromPicker(v: unknown, tz: string): string | null {
  if (typeof v === 'string' && DATE_RE.test(v)) return v
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{10,14}$/.test(v) ? Number(v) : NaN
  if (!Number.isFinite(n)) return null
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(n))
  } catch { return null }
}

export async function endpointReply(req: Record<string, unknown>, deps: EndpointDeps, tz = 'UTC'): Promise<EndpointReply> {
  const action = String(req.action || '')
  const data = (req.data && typeof req.data === 'object' ? req.data : {}) as Record<string, unknown>
  if (action === 'ping') return { data: { status: 'active' } }
  // Error notification from the WhatsApp client (e.g. our previous answer was invalid).
  if (typeof data.error === 'string' || typeof data.error_key === 'string') return { data: { acknowledged: true } }

  if (action === 'INIT' || action === 'BACK') {
    return { screen: BOOKING_FIRST_SCREEN, data: { ...(await deps.initialData()) } }
  }
  if (action === 'data_exchange') {
    const init = await deps.initialData()
    const serviceId = typeof data.service === 'string' ? data.service : ''
    const date = dateFromPicker(data.date, tz)
    if (!init.services.some(s => s.id === serviceId) || !date || date < init.min_date || date > init.max_date) {
      return { screen: BOOKING_FIRST_SCREEN, data: { ...init, error_message: flowText(deps.lang, 'b_bad_request') } }
    }
    const slots = (await deps.slots(serviceId, date)).slice(0, MAX_SLOT_OPTIONS)
    if (!slots.length) {
      // verify: `error_message` in data shows a snackbar on the current screen.
      return { screen: BOOKING_FIRST_SCREEN, data: { ...init, error_message: flowText(deps.lang, 'b_no_slots') } }
    }
    return {
      screen: BOOKING_TIME_SCREEN,
      data: {
        slots: slots.map(s => ({ id: slotId(s.start, s.staff_id), title: s.label })),
        service_id: serviceId,
        date,
        summary: await deps.summary(serviceId, date),
      },
    }
  }
  return { screen: BOOKING_FIRST_SCREEN, data: { ...(await deps.initialData()), error_message: flowText(deps.lang, 'b_bad_request') } }
}
