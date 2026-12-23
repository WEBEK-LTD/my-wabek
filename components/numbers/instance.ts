import messages from '@/locales/dashboard/instances'

export interface Instance {
  id: string
  phone_number: string
  display_name: string | null
  status: string
  instance_type?: string | null
  phone_number_id?: string | null
  waba_id?: string | null
  webhook_url?: string | null
  qr_code?: string | null
  is_default?: boolean | null
  created_at?: string
  offline_since?: string | null
  lost_notified_at?: string | null
  /** Cloud API: what Meta says about the number (lib/cloud-number.ts). */
  meta_status?: string | null
  meta_checked_at?: string | null
  registration_error?: Problem | null
  webhook_error?: Problem | null
  has_register_pin?: boolean
}

export interface Problem { code: string; message?: string }

export const isWebInstance = (i: Instance) => i.instance_type === 'wa_web'
/** A QR code was made for it, but no phone ever scanned one. */
export const isNeverLinked = (i: Instance) => isWebInstance(i) && !/\d/.test(i.phone_number || '')
export const numberName = (i: Instance) => i.display_name || (isNeverLinked(i) ? '' : i.phone_number) || ''

/** Why customers' messages cannot reach WABEK, or null. */
export const receiveProblem = (i: Instance): Problem | null =>
  isWebInstance(i) ? null : i.webhook_error || (!i.waba_id && !i.meta_checked_at ? { code: 'no_waba' } : null)

/** The problem an API answer names (codes: CLOUD_PROBLEMS in lib/cloud-number.ts), or null for any other error. */
export function problemOf(e: unknown): Problem | null {
  const d = (e as { response?: { data?: { code?: string; problem?: string; meta_reason?: string } } })?.response?.data
  const code = d?.code === 'meta_rejected' ? d.problem || 'other' : d?.code
  return code && `cp_${code}` in messages.en ? { code, message: d?.meta_reason } : null
}
