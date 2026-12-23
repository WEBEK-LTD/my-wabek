// Courier mode (own delivery, roadmap #63): the signed-in team member's route.
// Server: GET /api/delivery/me, POST /api/delivery/me/jobs/:id (lib/delivery).
import { api } from './api'

export type StopStatus = 'unassigned' | 'assigned' | 'picked_up' | 'on_the_way' | 'delivered' | 'failed' | 'cancelled'

export interface Stop {
  id: string; status: StopStatus; order_ref: string | null; sequence: number; carried?: boolean; route_date: string
  customer_name: string | null; customer_phone: string | null; address_text: string | null; city: string | null; notes: string | null
  lat: number | null; lng: number | null; currency: string; cod_amount: number; cash_collected: number | null
  has_photo: boolean; has_signature: boolean; otp_sent_at: string | null; otp_verified_at: string | null; otp_locked: boolean
  eta_at: string | null; failure_reason: string | null
  links: { navigate: string | null; call: string | null; whatsapp: string | null }
}

interface Cash { due: number; collected: number; currency: string | null }

export interface CourierRoute {
  courier: { id: string; name: string }; store: string; date: string; timezone: string
  proof: { require_photo: boolean; require_signature: boolean; require_otp: boolean }
  jobs: Stop[]; cash: Cash & { delivered: number; failed: number; currencies?: Cash[] }
}

export const FAILURE_REASONS = ['no_answer', 'not_home', 'wrong_address', 'refused', 'rescheduled', 'no_cash', 'damaged', 'other'] as const
export const OPEN: StopStatus[] = ['assigned', 'picked_up', 'on_the_way']
export const isOpen = (s: StopStatus) => OPEN.includes(s)

export const STOP_TONE: Record<StopStatus, 'neutral' | 'success' | 'danger' | 'warning' | 'brand' | 'violet' | 'dark'> = {
  unassigned: 'neutral', assigned: 'warning', picked_up: 'violet', on_the_way: 'brand', delivered: 'success', failed: 'danger', cancelled: 'neutral',
}

/** Open stops first (in route order), then finished ones. */
export function sortStops(jobs: Stop[]): Stop[] {
  return jobs.filter(j => j.status !== 'cancelled').sort((a, b) => Number(!isOpen(a.status)) - Number(!isOpen(b.status)) || a.sequence - b.sequence)
}

export function progress(jobs: Stop[]) {
  const list = jobs.filter(j => j.status !== 'cancelled')
  const done = list.filter(j => j.status === 'delivered' || j.status === 'failed').length
  return { total: list.length, done, pct: list.length ? done / list.length : 0 }
}

/** The next status button for a stop (null = deliver / fail only). */
export const nextStep = (s: StopStatus): 'picked_up' | 'on_the_way' | null => (s === 'assigned' ? 'picked_up' : s === 'picked_up' ? 'on_the_way' : null)

export const stopAction = (id: string, body: Record<string, unknown>) =>
  api<{ job: Stop }>(`/api/delivery/me/jobs/${id}`, { method: 'POST', body })
