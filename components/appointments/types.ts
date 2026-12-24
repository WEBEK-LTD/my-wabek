// Client-side shapes returned by /api/appointments/*.
export interface Appt {
  id: string
  service_id: string | null
  staff_id: string | null
  contact_id: string | null
  customer_name: string | null
  customer_phone: string | null
  customer_email: string | null
  starts_at: string
  ends_at: string
  status: 'pending_payment' | 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'no_show'
  source: string
  notes: string | null
  price: number
  currency: string
  deposit_amount: number
  deposit_status: 'none' | 'pending' | 'paid' | 'expired' | 'refunded'
  customer_confirmed_at: string | null
  risk_score: number
  risk_level: 'low' | 'medium' | 'high'
  manage_url: string
  created_at: string
  /** The last reminder failed: why, and when it is tried again. */
  reminder_error?: string | null
  reminder_retry_at?: string | null
}

export interface Service {
  id: string
  name: string
  description: string | null
  duration_min: number
  price: number
  buffer_before_min: number
  buffer_after_min: number
  color: string
  deposit_override: number | null
  is_public: boolean
  is_active: boolean
  sort_order: number
  staff_ids: string[]
}

export interface TimeRange { start: string; end: string }
export type Week = Partial<Record<'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat', TimeRange[]>>

export interface Staff {
  id: string
  name: string
  email: string | null
  phone: string | null
  color: string
  is_active: boolean
  working_hours: Week
  sort_order: number
  /** Person of the account whose "today" counts these appointments; null = the owner. */
  member_user_id: string | null
  google_connected: boolean
  google_email: string | null
  google_synced_at: string | null
  google_sync_error: string | null
  /** Events of cancelled appointments that Google has not deleted yet. */
  google_pending_deletes?: string[]
}
