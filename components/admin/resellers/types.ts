import { useQuery } from 'react-query'
import axios from 'axios'

export interface ResellerProfile {
  id: string
  user_id: string
  payment_method?: string | null
  payout_schedule?: string | null
  payout_method?: string | null
  balance_pending?: number | null
  balance_paid?: number | null
  balance_total?: number | null
  payout_details?: unknown
  referral_commission_pct?: number | null
  is_approved: boolean
  /** pending | approved | rejected | revoked (derived server-side before migration 038). */
  approval_status?: 'pending' | 'approved' | 'rejected' | 'revoked' | null
  approved_at?: string | null
  notes?: string | null
  created_at?: string | null
  stripe_connect_account_id?: string | null
  /** Who charges this reseller's customers: own Stripe keys, Stripe Connect or the platform. */
  billing_mode?: 'own_keys' | 'connect' | 'platform' | null
  /** Own Stripe keys: not_set | keys_saved | active | webhook_verified. */
  own_stripe_status?: 'not_set' | 'keys_saved' | 'active' | 'webhook_verified' | null
  user?: { id: string; name: string | null; email: string } | null
}

export interface PendingPayout {
  id: string
  reseller_id: string
  amount: number
  method?: string | null
  created_at: string
  reseller?: { name: string | null; email: string } | null
}

export interface PayoutsResponse { resellers: ResellerProfile[]; pendingPayouts: PendingPayout[] }

/** GET /api/admin/payouts. `key` keeps each page's original cache key. */
export function useResellers(key: string) {
  return useQuery<PayoutsResponse>(key, () => axios.get('/api/admin/payouts').then(r => r.data))
}

export const RESELLER_KEYS = ['admin-resellers', 'admin-payouts-only']

export const PAYOUT_METHODS = ['bank_transfer', 'paypal', 'wise', 'crypto', 'stripe', 'other'] as const
