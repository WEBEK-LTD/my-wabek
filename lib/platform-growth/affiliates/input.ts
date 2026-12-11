// Validation of affiliate form input (shared by the affiliate and admin APIs).
import { PAYOUT_METHODS, type PayoutMethod } from './core'

export type ApplyInput = { website: string | null; channels: string | null; payout_method: PayoutMethod; payout_details: string | null }

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim()
  return s ? s.slice(0, max) : null
}

/** Parses the apply / update body. `partial` = only the fields present. */
export function parseAffiliateInput(body: unknown, allowed: readonly PayoutMethod[], partial: boolean):
  { ok: true; value: Partial<ApplyInput> } | { ok: false; code: string; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const out: Partial<ApplyInput> = {}
  if (!partial || 'website' in b) {
    const w = text(b.website, 200)
    if (w && !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(w)) return { ok: false, code: 'invalid_website', error: 'Enter a full web address (https://…)' }
    out.website = w
  }
  if (!partial || 'channels' in b) out.channels = text(b.channels, 1000)
  if (!partial || 'payout_method' in b) {
    const m = String(b.payout_method || '')
    if (!(PAYOUT_METHODS as readonly string[]).includes(m) || !allowed.includes(m as PayoutMethod)) return { ok: false, code: 'invalid_payout_method', error: 'Choose a payout method' }
    out.payout_method = m as PayoutMethod
  }
  if ('payout_details' in b) {
    const d = text(b.payout_details, 300)
    if (d && d.length < 4) return { ok: false, code: 'invalid_payout_details', error: 'Payout details are too short' }
    if (d && out.payout_method === 'paypal' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d)) return { ok: false, code: 'invalid_payout_details', error: 'Enter your PayPal e-mail address' }
    out.payout_details = d
  }
  if (!partial && !out.channels) return { ok: false, code: 'channels_required', error: 'Tell us how you will promote WABEK' }
  return { ok: true, value: out }
}
