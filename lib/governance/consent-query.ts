// Consent log listing / export filters (dashboard + v1 API).
import { supabaseAdmin } from '../supabase'
import { CONSENT_CHANNELS } from './privacy-logic'

export interface ConsentFilter { status?: 'granted' | 'withdrawn'; channel?: string; contact_id?: string; phone?: string; from?: string; to?: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseConsentFilter(q: Record<string, unknown>): ConsentFilter {
  const s = (k: string) => (typeof q[k] === 'string' ? (q[k] as string).trim() : '')
  const f: ConsentFilter = {}
  if (s('status') === 'granted' || s('status') === 'withdrawn') f.status = s('status') as ConsentFilter['status']
  if ((CONSENT_CHANNELS as readonly string[]).includes(s('channel'))) f.channel = s('channel')
  if (UUID.test(s('contact_id'))) f.contact_id = s('contact_id')
  const digits = s('phone').replace(/\D/g, '')
  if (digits.length >= 4) f.phone = digits.slice(0, 20)
  for (const k of ['from', 'to'] as const) if (/^\d{4}-\d{2}-\d{2}$/.test(s(k))) f[k] = s(k)
  return f
}

export function consentQuery(ownerId: string, f: ConsentFilter, select = '*', count = false) {
  let q = supabaseAdmin().from('consent_records').select(select, count ? { count: 'exact' } : undefined).eq('user_id', ownerId)
  if (f.status) q = q.eq('status', f.status)
  if (f.channel) q = q.eq('channel', f.channel)
  if (f.contact_id) q = q.eq('contact_id', f.contact_id)
  if (f.phone) q = q.ilike('phone', `%${f.phone}%`)
  if (f.from) q = q.gte('created_at', `${f.from}T00:00:00Z`)
  if (f.to) q = q.lte('created_at', `${f.to}T23:59:59.999Z`)
  return q.order('created_at', { ascending: false })
}
