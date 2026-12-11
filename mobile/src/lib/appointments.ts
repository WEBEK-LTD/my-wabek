// Appointments of one day (web API: pages/api/appointments/index.ts and [id].ts; rules: lib/appointments/*).

export const APPT_STATUSES = ['pending_payment', 'pending', 'confirmed', 'completed', 'cancelled', 'no_show'] as const
export type ApptStatus = (typeof APPT_STATUSES)[number]

export interface Appointment {
  id: string
  service_id: string | null
  staff_id: string | null
  contact_id: string | null
  customer_name: string | null
  customer_phone: string | null
  starts_at: string
  ends_at: string
  status: ApptStatus
  source: string
  notes: string | null
  price: number
  currency: string
  deposit_amount: number
  deposit_status: string
  customer_confirmed_at: string | null
  risk_score: number
  risk_level: 'low' | 'medium' | 'high'
}

export interface ApptService { id: string; name: string; color?: string | null; duration_min?: number }
export interface ApptStaff { id: string; name: string; color?: string | null }

/** PATCH /api/appointments/:id { action } — the actions this server knows. */
export type ApptAction = 'confirm' | 'complete' | 'no_show' | 'cancel' | 'resend'

type Tone = 'neutral' | 'success' | 'danger' | 'warning' | 'brand' | 'violet'
export const APPT_TONE: Record<ApptStatus, Tone> = {
  pending_payment: 'warning', pending: 'neutral', confirmed: 'brand', completed: 'success', cancelled: 'danger', no_show: 'warning',
}

/** Actions allowed for a status (same checks as the server). */
export function apptActions(status: ApptStatus): ApptAction[] {
  const out: ApptAction[] = []
  if (status === 'pending' || status === 'pending_payment') out.push('confirm')
  if (status !== 'cancelled' && status !== 'completed') out.push('complete')
  if (status !== 'cancelled' && status !== 'no_show') out.push('no_show')
  if (status === 'pending' || status === 'confirmed') out.push('resend')
  if (status !== 'cancelled') out.push('cancel')
  return out
}

/** The one big button on a card: confirm a pending booking, else mark a booked one as attended. */
export function primaryAction(status: ApptStatus): ApptAction | null {
  if (status === 'pending' || status === 'pending_payment') return 'confirm'
  if (status === 'confirmed') return 'complete'
  return null
}

/** Local midnight-to-midnight range of a day, as the ISO strings the API expects. */
export function dayRange(day: Date): { from: string; to: string } {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate())
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
  return { from: start.toISOString(), to: end.toISOString() }
}

export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** Where an appointment stands right now: done, happening, next up, later. */
export type TimeState = 'past' | 'now' | 'next' | 'later'
export function timeStates(list: Appointment[], now: number = Date.now()): Record<string, TimeState> {
  const out: Record<string, TimeState> = {}
  let nextGiven = false
  for (const a of [...list].sort((x, y) => x.starts_at.localeCompare(y.starts_at))) {
    const s = Date.parse(a.starts_at), e = Date.parse(a.ends_at)
    if (e <= now) out[a.id] = 'past'
    else if (s <= now) out[a.id] = 'now'
    else if (!nextGiven && a.status !== 'cancelled') { out[a.id] = 'next'; nextGiven = true }
    else out[a.id] = 'later'
  }
  return out
}

export function daySummary(list: Appointment[]) {
  const live = list.filter(a => a.status !== 'cancelled')
  return {
    total: live.length,
    toConfirm: list.filter(a => a.status === 'pending' || a.status === 'pending_payment').length,
    done: list.filter(a => a.status === 'completed').length,
    noShow: list.filter(a => a.status === 'no_show').length,
  }
}
