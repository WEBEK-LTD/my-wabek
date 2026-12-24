// CRM scheduling — two-way Google Calendar sync per staff member. Server-side.
//
//   WABEK → Google: every booked / moved / cancelled appointment of a connected
//                   staff member is inserted / patched / deleted in their
//                   calendar (event tagged with extendedProperties.private.wabek_appointment_id).
//   Google → WABEK: the cron (lib/appointments/cron.ts) reads the calendar for
//                   the booking window: other busy events become time off
//                   (source 'google', so they block slots); WABEK events moved
//                   or deleted in Google move / cancel the appointment.
//
// OAuth 2.0 web-server flow, offline access, scope calendar.events (+ openid
// email to show which account is connected). Needs GOOGLE_CALENDAR_CLIENT_ID /
// GOOGLE_CALENDAR_CLIENT_SECRET (a Google Cloud OAuth client with redirect URI
// <app>/api/appointments/google/callback). Refresh tokens are encrypted.
// Endpoints follow Google's documented REST API (Calendar API v3).
import axios from 'axios'
import { platformKeys } from '@/lib/platform-keys'
import { supabaseAdmin } from '@/lib/supabase'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { appBaseUrl } from '@/lib/email'

type DB = ReturnType<typeof supabaseAdmin>
interface SettingsLike { timezone: string; max_advance_days: number; business_name?: string | null }
interface Appt {
  id: string; user_id: string; staff_id: string | null; service_id: string | null; status: string
  starts_at: string; ends_at: string; customer_name: string | null; customer_phone: string | null; notes: string | null
  google_event_id: string | null
}
interface StaffG { id: string; user_id: string; google_refresh_token?: string | null; google_calendar_id?: string | null }

export const GOOGLE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events']
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const API = 'https://www.googleapis.com/calendar/v3'

export async function googleConfig(): Promise<{ clientId: string; clientSecret: string } | null> {
  const { GOOGLE_CALENDAR_CLIENT_ID: clientId, GOOGLE_CALENDAR_CLIENT_SECRET: clientSecret } = await platformKeys(['GOOGLE_CALENDAR_CLIENT_ID', 'GOOGLE_CALENDAR_CLIENT_SECRET'] as const)
  return clientId && clientSecret ? { clientId, clientSecret } : null
}
export const googleRedirectUri = () => `${appBaseUrl()}/api/appointments/google/callback`

export async function googleAuthUrl(state: string): Promise<string | null> {
  const cfg = await googleConfig()
  if (!cfg) return null
  const q = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: googleRedirectUri(), response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  })
  return `${AUTH_URL}?${q.toString()}`
}

const aad = (staffId: string) => `appointment_staff:${staffId}:google_refresh_token`
export const encryptRefreshToken = (staffId: string, token: string) => encryptSecret(token, aad(staffId))
const refreshTokenOf = (s: StaffG) => decryptSecret(s.google_refresh_token, aad(s.id))

/** Authorization code → refresh token + the Google account's email. */
export async function exchangeCode(code: string): Promise<{ refreshToken: string; email: string | null }> {
  const cfg = await googleConfig()
  if (!cfg) throw new Error('google_not_configured')
  const { data } = await axios.post(TOKEN_URL, new URLSearchParams({
    code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: googleRedirectUri(), grant_type: 'authorization_code',
  }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 })
  if (!data?.refresh_token) throw new Error('no_refresh_token')
  let email: string | null = null
  try {
    const payload = JSON.parse(Buffer.from(String(data.id_token || '').split('.')[1] || '', 'base64url').toString('utf8'))
    email = typeof payload?.email === 'string' ? payload.email : null
  } catch { /* email is cosmetic */ }
  return { refreshToken: data.refresh_token, email }
}

const tokenCache = new Map<string, { token: string; exp: number }>()

async function accessToken(staff: StaffG): Promise<string | null> {
  const cfg = await googleConfig()
  const refresh = refreshTokenOf(staff)
  if (!cfg || !refresh) return null
  const hit = tokenCache.get(staff.id)
  if (hit && hit.exp > Date.now() + 60_000) return hit.token
  const { data } = await axios.post(TOKEN_URL, new URLSearchParams({
    client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: refresh, grant_type: 'refresh_token',
  }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 })
  const token = String(data?.access_token || '')
  if (!token) return null
  tokenCache.set(staff.id, { token, exp: Date.now() + (Number(data?.expires_in) || 3000) * 1000 })
  return token
}

export async function revokeGoogle(staff: StaffG): Promise<void> {
  const refresh = refreshTokenOf(staff)
  tokenCache.delete(staff.id)
  if (!refresh) return
  await axios.post(`${REVOKE_URL}?token=${encodeURIComponent(refresh)}`, null, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }).catch(() => {})
}

const cal = (s: StaffG) => encodeURIComponent(s.google_calendar_id || 'primary')
const errText = (e: unknown) => {
  const x = e as { response?: { status?: number; data?: { error?: { message?: string } | string } } }
  const d = x?.response?.data?.error
  return `${x?.response?.status || ''} ${typeof d === 'string' ? d : d?.message || (e as Error)?.message || ''}`.trim().slice(0, 300)
}

async function loadStaffG(db: DB, staffId: string | null): Promise<StaffG | null> {
  if (!staffId) return null
  const { data } = await db.from('appointment_staff').select('id, user_id, google_refresh_token, google_calendar_id').eq('id', staffId).maybeSingle()
  const s = data as StaffG | null
  return s?.google_refresh_token ? s : null
}

/** Insert / update the appointment in its staff member's calendar (cancelled → delete). */
export async function pushToGoogle(db: DB, settings: SettingsLike, a: Appt): Promise<void> {
  if (!(await googleConfig())) return
  if (a.status === 'cancelled') return removeFromGoogle(db, a)
  const staff = await loadStaffG(db, a.staff_id)
  if (!staff) return
  try {
    const token = await accessToken(staff)
    if (!token) return
    const { data: svc } = a.service_id ? await db.from('appointment_services').select('name').eq('id', a.service_id).maybeSingle() : { data: null }
    const service = (svc as { name?: string } | null)?.name || ''
    const body = {
      summary: [service, a.customer_name].filter(Boolean).join(' — ') || 'Appointment',
      description: [a.customer_phone ? `+${a.customer_phone}` : '', a.notes || '', settings.business_name || ''].filter(Boolean).join('\n'),
      start: { dateTime: a.starts_at, timeZone: settings.timezone },
      end: { dateTime: a.ends_at, timeZone: settings.timezone },
      extendedProperties: { private: { wabek_appointment_id: a.id } },
      status: 'confirmed',
    }
    const headers = { Authorization: `Bearer ${token}` }
    if (a.google_event_id) {
      try {
        await axios.patch(`${API}/calendars/${cal(staff)}/events/${encodeURIComponent(a.google_event_id)}`, body, { headers, timeout: 15000 })
        return
      } catch (e) {
        if ((e as { response?: { status?: number } })?.response?.status !== 404 && (e as { response?: { status?: number } })?.response?.status !== 410) throw e
      }
    }
    const { data } = await axios.post(`${API}/calendars/${cal(staff)}/events`, body, { headers, timeout: 15000 })
    if (data?.id) await db.from('appointments').update({ google_event_id: data.id }).eq('id', a.id)
  } catch (e) {
    console.error('[appointments] google push failed:', errText(e))
    await db.from('appointment_staff').update({ google_sync_error: errText(e) }).eq('id', staff.id)
  }
}

export async function removeFromGoogle(db: DB, a: Appt): Promise<void> {
  if (!(await googleConfig()) || !a.google_event_id) return
  const staff = await loadStaffG(db, a.staff_id)
  if (!staff) return
  try {
    const token = await accessToken(staff)
    if (!token) return
    await axios.delete(`${API}/calendars/${cal(staff)}/events/${encodeURIComponent(a.google_event_id)}`, { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 })
  } catch (e) {
    const st = (e as { response?: { status?: number } })?.response?.status
    if (st !== 404 && st !== 410) {
      // It would stay in the person's calendar for ever: the next sync deletes it.
      console.error('[appointments] google delete failed:', errText(e))
      const { data } = await db.from('appointment_staff').select('google_pending_deletes').eq('id', staff.id).maybeSingle()
      const waiting = (data as { google_pending_deletes?: string[] } | null)?.google_pending_deletes || []
      await db.from('appointment_staff').update({ google_pending_deletes: Array.from(new Set([...waiting, a.google_event_id])).slice(-500), google_sync_error: errText(e) }).eq('id', staff.id)
    }
  }
  await db.from('appointments').update({ google_event_id: null }).eq('id', a.id)
}

/** Events that could not be deleted earlier. Returns how many are still left. */
async function retryDeletes(db: DB, staff: StaffG, token: string): Promise<number> {
  const { data } = await db.from('appointment_staff').select('google_pending_deletes').eq('id', staff.id).maybeSingle()
  const ids = (data as { google_pending_deletes?: string[] } | null)?.google_pending_deletes || []
  if (!ids.length) return 0
  const left: string[] = []
  for (const id of ids) {
    try {
      if (left.length >= 3) { left.push(id); continue }
      await axios.delete(`${API}/calendars/${cal(staff)}/events/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 })
    } catch (e) {
      const st = (e as { response?: { status?: number } })?.response?.status
      if (st !== 404 && st !== 410) left.push(id)
    }
  }
  await db.from('appointment_staff').update({ google_pending_deletes: left }).eq('id', staff.id)
  return left.length
}

import { planGoogleSync, type GEvent } from './core'
export { planGoogleSync }

/** Google → WABEK for one staff member (cron). */
export async function pullFromGoogle(db: DB, settings: SettingsLike & { user_id: string }, staff: StaffG): Promise<{ busy: number; moved: number; deleted: number }> {
  const token = await accessToken(staff)
  if (!token) return { busy: 0, moved: 0, deleted: 0 }
  const left = await retryDeletes(db, staff, token)
  const now = Date.now()
  const timeMin = new Date(now - 86400_000).toISOString()
  const timeMax = new Date(now + settings.max_advance_days * 86400_000).toISOString()
  const events: GEvent[] = []
  let pageToken: string | undefined
  for (let i = 0; i < 5; i++) {
    const { data } = await axios.get(`${API}/calendars/${cal(staff)}/events`, {
      headers: { Authorization: `Bearer ${token}` }, timeout: 20000,
      params: { timeMin, timeMax, singleEvents: true, showDeleted: true, maxResults: 2500, ...(pageToken ? { pageToken } : {}) },
    })
    events.push(...((data?.items || []) as GEvent[]))
    pageToken = data?.nextPageToken
    if (!pageToken) break
  }
  const plan = planGoogleSync(events, settings.timezone)

  await db.from('appointment_time_off').delete().eq('staff_id', staff.id).eq('source', 'google').gte('ends_at', timeMin)
  if (plan.busy.length) {
    await db.from('appointment_time_off').insert(plan.busy.map(b => ({
      user_id: staff.user_id, staff_id: staff.id, starts_at: b.start, ends_at: b.end, source: 'google', external_id: b.external_id, reason: null,
    })))
  }

  let moved = 0, deleted = 0
  // By event: a copy, or the old event of an appointment that got a new one, changes nothing.
  const movedBy = new Map(plan.moved.map(m => [m.eventId, m]))
  const gone = new Set(plan.deleted.map(d => d.eventId))
  const ids = Array.from(new Set([...plan.moved, ...plan.deleted].map(x => x.appointmentId)))
  if (ids.length) {
    const rows: Appt[] = []
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await db.from('appointments').select('*').eq('user_id', staff.user_id).eq('staff_id', staff.id).in('id', ids.slice(i, i + 200))
      rows.push(...((data || []) as Appt[]))
    }
    const { loadSettings, cancelAppointment, movedFields, notifyCustomer } = await import('./server')
    const full = await loadSettings(db, staff.user_id)
    for (const a of rows) {
      if (!a.google_event_id || !['pending', 'confirmed', 'pending_payment'].includes(a.status)) continue
      if (gone.has(a.google_event_id)) {
        await db.from('appointments').update({ google_event_id: null }).eq('id', a.id)
        await cancelAppointment(db, full, { ...(a as unknown as Record<string, unknown>), google_event_id: null } as never, { by: 'business', reason: 'google_calendar' })
        deleted++
        continue
      }
      const m = movedBy.get(a.google_event_id)
      if (m && m.appointmentId === a.id && (m.start !== new Date(a.starts_at).toISOString() || m.end !== new Date(a.ends_at).toISOString())) {
        const r = await db.from('appointments').update({ starts_at: m.start, ends_at: m.end, ...movedFields() }).eq('id', a.id)
        if (!r.error) {
          moved++
          const { data: fresh } = await db.from('appointments').select('*').eq('id', a.id).single()
          if (fresh) await notifyCustomer(db, full, fresh as never, 'rescheduled')
        }
      }
    }
  }
  await db.from('appointment_staff').update({ google_synced_at: new Date().toISOString(), ...(left ? {} : { google_sync_error: null }) }).eq('id', staff.id)
  return { busy: plan.busy.length, moved, deleted }
}

export const googleErrorText = errText
