import { symbolOrder } from '@/lib/symbol-order'
import axios from 'axios'
import { useQuery } from 'react-query'
import { apiError } from '@/components/analytics/format'
import type { Tone } from '@/components/ui'
import type { ConnectorCategory, ProviderId } from '@/lib/integrations/types'
import type { PlanFeature } from '@/lib/integrations/registry'

export interface PublicConnection {
  id: string
  provider: ProviderId
  category: ConnectorCategory
  status: 'pending' | 'connected' | 'error' | 'disconnected'
  display_name: string | null
  external_account_id: string | null
  settings: Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  import_only: boolean
  has_credentials: string[]
  last_sync_at: string | null
  last_webhook_at: string | null
  last_error: string | null
  last_error_at: string | null
  created_at: string
  webhooks: 'auto' | 'manual' | 'none'
}

export interface Gate { features: Record<PlanFeature, boolean>; maxConnections: number; usedConnections: number }

export interface ConnectionsResponse { connections: PublicConnection[]; gate: Gate; oauth_ready: Record<string, boolean> }

export function useConnections() {
  return useQuery<ConnectionsResponse>('crm-connections', () => axios.get('/api/integrations/connections').then(r => r.data), { staleTime: 15000, retry: 1 })
}

/** Error codes the connector APIs answer with → dictionary key (err_<code>). */
const KNOWN = ['auth_failed', 'forbidden', 'account_already_linked', 'oauth_not_configured', 'invalid_url', 'plan_limit', 'missing_fields',
  'provider_timeout', 'provider_unreachable', 'not_migrated', 'rate_limited', 'invalid_state', 'access_denied', 'invalid_file',
  'missing_phone_column', 'already_invoiced', 'not_supported', 'provider_error', 'member_forbidden']

export function errorKey(code: unknown): string | null {
  return typeof code === 'string' && KNOWN.includes(code) ? `err_${code}` : null
}

/** Translated error for an axios failure (our codes first, then the shared handler). */
export function errMessage(e: unknown, t: (k: never) => string): string {
  const data = (e as { response?: { data?: { code?: string; error?: string } } })?.response?.data
  const key = errorKey(data?.code)
  if (key) {
    const base = t(key as never)
    // Provider errors carry the provider's own text — show it after ours.
    return data?.code === 'provider_error' && data?.error ? `${base} (${data.error})` : base
  }
  return apiError(e)
}

export const STAGE_TONE: Record<string, Tone> = {
  // orders
  pending: 'warning', confirmed: 'brand', processing: 'violet', shipped: 'info', delivered: 'success', cancelled: 'danger', refunded: 'neutral', unknown: 'neutral',
  // carts
  open: 'warning', notified: 'brand', converted: 'success', skipped: 'neutral', expired: 'neutral',
  // shipments
  created: 'neutral', picked_up: 'brand', in_transit: 'info', out_for_delivery: 'violet', failed_attempt: 'warning', returned: 'danger',
  // invoices
  draft: 'neutral', unpaid: 'warning', partial: 'violet', paid: 'success', void: 'neutral',
}

export const CATEGORY_TAB: Record<ConnectorCategory, string> = { store: 'store', shipping: 'shipping', accounting: 'accounting', crm: 'crm' }

export function money(amount: number | undefined, currency: string | undefined, locale: string): string {
  if (amount === undefined || amount === null || Number.isNaN(amount)) return '—'
  try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: currency || 'USD', maximumFractionDigits: 2 }).format(amount)) }
  catch { return `${amount} ${currency || ''}`.trim() }
}
