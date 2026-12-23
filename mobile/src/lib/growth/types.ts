// Answers of the server APIs the growth screens read (only the fields they use).
import type { EmailStats, LangText, QuoteStatus, SavingsValue } from './core'

export interface QuoteRow {
  id: string; number: string; title: string | null; customer_name: string | null; customer_phone: string | null; customer_company: string | null
  currency: string; total: number; status: QuoteStatus; valid_until: string | null; sent_at: string | null; first_viewed_at: string | null
  last_viewed_at: string | null; view_count: number; view_seconds: number; accepted_at: string | null; declined_at: string | null
  deal_id: string | null; contact_id?: string | null; created_at: string
  items?: { name: string; qty: number; unit_price: number; net: number }[]; subtotal?: number; discount_total?: number; tax_total?: number
  decision_name?: string | null; decline_reason?: string | null; notes?: string | null
}
export interface QuoteStats {
  total: number; sent: number; viewed: number; accepted: number; declined: number; accepted_value: number; open_value: number
  currency: string | null; used_this_month: number; limit_month: number
  by_currency?: { currency: string; open_value: number; accepted_value: number }[]
}

export interface LoyaltyMember { id: string; phone: string; name: string | null; contact_id: string | null; points_balance: number; lifetime_points: number; total_spent: number; orders_count: number; last_order_at: string | null }
export interface LoyaltyTx { id: string; kind: string; points: number; order_ref: string | null; amount: number | null; note: string | null; created_at: string; account?: { phone: string; name: string | null } | null }
export interface LoyaltyReward { id: string; name: string; description: string | null; points_cost: number; discount_type: 'percent' | 'fixed'; discount_value: number; valid_days: number; is_active: boolean }

export interface AutoCampaign { kind: 'birthday' | 'renewal' | 'winback'; id: string | null; enabled: boolean; config: { send_hour: number; inactive_days: number; days_before: number[]; coupon: { enabled: boolean } }; last_run_at: string | null; last_run_sent: number; run_state?: string | null; sent_30d: number; failed_30d: number }

export interface EmailCampaign { id: string; name: string; subject: string; status: string; scheduled_at: string | null; started_at: string | null; completed_at: string | null; total: number; last_error: string | null; created_at: string; stats: EmailStats; preheader?: string | null; from_name?: string | null }

export interface GoogleReview { id: string; star: number | null; comment: string | null; reviewer_name: string | null; is_anonymous: boolean; review_created_at: string | null; reply: string | null; reply_updated_at: string | null; ticket_number: number | null }
export interface ReviewConnection { location_title: string | null; review_url: string | null; alerts_enabled: boolean; negative_threshold: number; auto_ticket: boolean; average_rating: number | null; total_review_count: number | null; last_synced_at: string | null; last_sync_error: string | null }
export interface ReviewStats { total: number; average: number | null; replied: number; responseRate: number | null; unanswered: number; newThisMonth: number; negative: number }

export interface LeadForm { id: string; name: string; is_active: boolean; submissions_count: number; last_submission_at: string | null; create_deal: boolean }
export interface LeadSubmission { id: string; contact_id: string | null; deal_id: string | null; data: Record<string, unknown>; page_url: string | null; utm: Record<string, string>; created_at: string; contact?: { id: string; name: string | null; phone: string } | null }
export interface ChatSession { id: string; name: string | null; phone: string | null; email: string | null; question: string | null; status: string; page_url: string | null; created_at: string; handed_off_at: string | null; contact: { id: string; name: string | null; phone: string } | null }

export interface WaLink { id: string; name: string; channel: string; code: string; source_label: string | null; prefilled_text: string | null; share_title?: string | null; share_description?: string | null; share_image_url?: string | null; is_active: boolean; clicks?: number; clicks_count?: number; leads: number; messages: number; conversions: number; created_at: string }
export interface WaNumber { id: string; name: string | null; display_name: string | null; phone_number: string | null; status: string; is_default: boolean; channel?: string }

export interface PortalSettings { enabled: boolean; slug: string | null; business_name: string | null; sections?: Record<string, boolean> | null }
export interface PortalActivity { id: string; kind: string; created_at: string; contact: { name: string | null; phone: string } | null }
export interface PortalSession { id: string; contact_id: string; phone: string; last_seen_at: string | null; created_at: string; expires_at: string; contact: { name: string | null; phone: string } | null }

export interface AcademyCourse { id: string; slug: string; title: LangText; summary: LangText; level: string; is_certification: boolean; lessons: number; duration_min: number; questions: number; completed_lessons: number; best_score_pct: number; passed_at: string | null; progress_pct: number }
export interface AcademyCert { serial: string; holder_name: string; company: string | null; issued_at: string; verify_url: string }

export interface MktApp { id: string; name: string; category: string; tagline: LangText; description: LangText; icon_url: string | null; pricing_model: string; price: number; currency: string; rating_avg: number; rating_count: number; installs_count: number; partner_name: string | null; scopes: string[] }
export interface MktInstall { id: string; status: string; installed_at: string; connected: boolean; app: MktApp }

export interface MigrationProject {
  id: string; status: string; source_crm: string; source_other: string | null; data_size: string; record_types: string[]; billing: string; price: number; currency: string
  preferred_date: string | null; scheduled_at?: string | null; created_at: string; checklist: { key: string; done: boolean }[]
  events: { id: string; kind: string; status: string | null; note: string | null; actor: string; created_at: string }[]
}

export interface SavingsAnswer { month: string; metrics: SavingsValue[]; hidden: string[]; partial: boolean }
