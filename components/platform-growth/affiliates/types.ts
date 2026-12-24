// Shapes returned by the affiliate APIs (dashboard + admin).
import type { Balance, ProgramSettings } from '@/lib/platform-growth/affiliates/core'
export type { Balance, ProgramSettings }

export type Terms = Pick<ProgramSettings, 'enabled' | 'cookie_days' | 'base_rate_pct' | 'recurring_months' | 'tiers' | 'hold_days' | 'min_payout' | 'payout_methods'>

export interface MyProfile {
  id: string; code: string; status: 'pending' | 'approved' | 'rejected' | 'suspended'
  website: string | null; channels: string | null; payout_method: string
  payout_details_masked: string; has_payout_details: boolean; rate_override_pct: number | null
  approved_at: string | null; created_at: string; link: string
}
export interface MyReferral { id: string; status: 'signed_up' | 'paid' | 'flagged' | 'rejected'; paid: boolean; created_at: string; email: string }
export interface Commission {
  id: string; period_index: number; gross_amount: number; currency: string; rate_pct: number; amount: number
  reversed_amount: number; status: 'pending' | 'approved' | 'flagged' | 'reversed'; available_at: string; reversal_reason: string | null; created_at: string
}
export interface Payout {
  id: string; amount: number; currency: string; method: string; status: 'requested' | 'approved' | 'paid' | 'rejected'
  reference: string | null; admin_note: string | null; requested_at: string; decided_at: string | null; paid_at: string | null
}
export interface MeResponse {
  program: Terms
  profile: MyProfile | null
  stats?: { clicks: number; clicks_30d: number; signups: number; paid: number; current_rate_pct: number }
  balances?: Balance[]
  open_request?: boolean
  /** All rows; the lists hold the newest 100. */
  totals?: { referrals: number; commissions: number; payouts: number }
  referrals?: MyReferral[]
  commissions?: Commission[]
  payouts?: Payout[]
}
