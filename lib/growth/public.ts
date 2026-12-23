// Helpers for the public (no sign-in) growth pages: quote, review, referral.
import { createHash } from 'crypto'
import type { NextApiRequest } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanFeature, getClientIp } from '@/lib/middleware'
import { companyName, type GrowthSettings } from './settings'

export interface PublicBrand { company: string; logo_url: string; color: string; address: string; phone: string; email: string; website: string; footer: string; hide_powered_by: boolean }

export async function publicBrand(userId: string, settings: GrowthSettings): Promise<PublicBrand> {
  // The white-label logo and the hidden "Powered by" are there as long as the plan has white label.
  const { data } = await supabaseAdmin().from('white_label_settings').select('brand_logo, hide_powered_by').eq('user_id', userId).maybeSingle()
  const wl = data && await checkPlanFeature(userId, 'allow_white_label') ? data : null
  const wlLogo = typeof wl?.brand_logo === 'string' && wl.brand_logo.startsWith('https://') ? wl.brand_logo : ''
  return {
    company: await companyName(userId, settings),
    logo_url: settings.brand.logo_url || wlLogo,
    color: settings.brand.color,
    address: settings.brand.address,
    phone: settings.brand.phone,
    email: settings.brand.email,
    website: settings.brand.website,
    footer: settings.brand.footer,
    hide_powered_by: !!wl?.hide_powered_by,
  }
}

/** Salted daily hash of the visitor IP (no raw IPs stored). */
export function ipHash(req: NextApiRequest): string {
  const day = new Date().toISOString().slice(0, 10)
  return createHash('sha256').update(`${getClientIp(req)}|${day}|${process.env.JWT_SECRET || 'wabek'}`).digest('hex').slice(0, 32)
}

export function deviceOf(ua: unknown): string {
  const s = String(ua || '')
  if (/iphone|ipad|ios/i.test(s)) return 'iOS'
  if (/android/i.test(s)) return 'Android'
  if (/windows/i.test(s)) return 'Windows'
  if (/mac os/i.test(s)) return 'macOS'
  if (/linux/i.test(s)) return 'Linux'
  return 'Other'
}
