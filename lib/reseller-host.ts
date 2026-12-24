// Which account's own (white-label) site a request came in on. Decided by the
// host the browser asked for, never by anything the page sends.
import type { NextApiRequest } from 'next'
import { supabaseAdmin } from './supabase'
import { checkPlanFeature } from './middleware'
import { isEmail } from './contact-input'
import { dnsTarget } from './white-label-domain'

export const requestHost = (req: NextApiRequest): string =>
  String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase().split(':')[0]

/** The platform's own addresses: its domain, the hosting previews and local work. */
export function isPlatformHost(host: string): boolean {
  const own = [process.env.NEXT_PUBLIC_APP_URL, process.env.URL].map(u => String(u || '').replace(/^https?:\/\//, '').split(/[/:]/)[0].toLowerCase()).filter(Boolean)
  return !host || ['waabek.com', 'localhost', '127.0.0.1', dnsTarget(), ...own].some(d => host === d || host.endsWith(`.${d}`)) || host.endsWith('.netlify.app')
}

export interface ResellerSite { ownerId: string; brandName: string | null; supportEmail: string | null }

/** null = the platform's own site. A foreign domain nobody has proven answers with ownerId ''. */
export async function resellerSite(req: NextApiRequest): Promise<ResellerSite | null> {
  const host = requestHost(req)
  if (isPlatformHost(host)) return null
  const none: ResellerSite = { ownerId: '', brandName: null, supportEmail: null }
  if (!/^[a-z0-9.-]{1,253}$/.test(host)) return none
  const { data, error } = await supabaseAdmin().from('white_label_settings').select('user_id, brand_name, support_email')
    .ilike('custom_domain', host).eq('domain_verified', true).limit(1).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data?.user_id || !(await checkPlanFeature(data.user_id as string, 'allow_white_label'))) return none
  const email = String(data.support_email || '').trim()
  return { ownerId: data.user_id as string, brandName: (data.brand_name as string) || null, supportEmail: isEmail(email) ? email : null }
}
