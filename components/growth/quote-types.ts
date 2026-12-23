import type { Tone } from '@/components/ui'

export type QuoteStatus = 'draft' | 'sent' | 'viewed' | 'accepted' | 'declined' | 'expired'

export interface QuoteListRow {
  id: string; number: string; title: string | null; customer_name: string | null; customer_phone: string | null; customer_company: string | null
  currency: string; total: number; status: QuoteStatus; valid_until: string | null; sent_at: string | null
  first_viewed_at: string | null; last_viewed_at: string | null; view_count: number; view_seconds: number
  accepted_at: string | null; declined_at: string | null; created_at: string
}

export interface QuoteItemForm { name: string; description: string; qty: number | string; unit_price: number | string; discount_pct: number | string; tax_pct: number | string }

export interface QuoteFull extends QuoteListRow {
  customer_email: string | null; contact_id: string | null; deal_id: string | null; order_id: string | null
  language: 'en' | 'ar' | 'fr' | 'tr'; items: Array<{ name: string; description: string; qty: number; unit_price: number; discount_pct: number; tax_pct: number; net: number }>
  discount_type: 'none' | 'percent' | 'fixed'; discount_value: number; subtotal: number; discount_total: number; tax_total: number
  terms: string | null; notes: string | null; accept_action: 'none' | 'create_order' | 'win_deal'; public_token: string
  decision_name: string | null; decline_reason: string | null; accept_error?: string | null
}

export const STATUS_TONE: Record<QuoteStatus, Tone> = {
  draft: 'neutral', sent: 'info', viewed: 'violet', accepted: 'success', declined: 'danger', expired: 'warning',
}
