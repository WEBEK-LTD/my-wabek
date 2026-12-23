// CRM scheduling — helpers for the public (no login) booking, queue and event pages.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitAsync } from '@/lib/middleware'
import { SLUG_RE, depositFor } from './core'
import { NotMigrated, planAccess, withDefaults, type Access, type Settings, type ServiceRow } from './server'
export { paymentsConfigured } from './payments'

export const publicReadLimit = rateLimitAsync({ maxRequests: 120, windowMs: 60_000 })
export const publicWriteLimit = rateLimitAsync({ maxRequests: 10, windowMs: 60_000 })
/** Joining a queue or an event: everybody in the room can share one Wi-Fi address. */
export const publicJoinLimit = rateLimitAsync({ maxRequests: 40, windowMs: 60_000 })

/** The account behind a public booking link, when booking is on and the plan allows it. */
export async function accountBySlug(slug: unknown): Promise<{ settings: Settings; access: Access } | null> {
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) return null
  const db = supabaseAdmin()
  const { data, error } = await db.from('appointment_settings').select('*').eq('slug', slug).maybeSingle()
  if (error || !data) return null
  const settings = withDefaults((data as Settings).user_id, data as Settings)
  if (!settings.booking_enabled) return null
  const access = await planAccess(settings.user_id).catch(() => null)
  if (!access?.appointments) return null
  return { settings, access }
}

export function businessOut(s: Settings) {
  return {
    name: s.business_name || '', logo_url: s.logo_url, brand_color: s.brand_color, intro: s.intro, address: s.address,
    timezone: s.timezone, currency: s.currency, slug: s.slug, waitlist_enabled: s.waitlist_enabled,
    allow_customer_cancel: s.allow_customer_cancel, cancel_notice_min: s.cancel_notice_min,
  }
}

/** `deposits` = the plan allows deposits and a payment provider is set up (paymentsConfigured). */
export function serviceOut(s: ServiceRow & { staff_ids: string[] }, settings: Settings, deposits: boolean) {
  return {
    id: s.id, name: s.name, description: s.description, duration_min: s.duration_min, price: Number(s.price) || 0,
    color: s.color, staff_ids: s.staff_ids, deposit: deposits ? depositFor(settings, s) : 0,
  }
}

export function publicError(res: NextApiResponse, e: unknown) {
  if (e instanceof NotMigrated) return res.status(404).json({ error: 'Not found' })
  console.error('[appointments public] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

export const noStore = (res: NextApiResponse) => res.setHeader('Cache-Control', 'no-store')
export const isHoneypot = (req: NextApiRequest) => typeof (req.body || {}).website === 'string' && (req.body || {}).website.trim() !== ''
