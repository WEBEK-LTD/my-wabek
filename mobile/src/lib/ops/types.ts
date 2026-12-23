// Answers of the server APIs the ops screens read (track M4). Field names match the server.

// ── Voice bot (/api/voice/*) — plan allow_voice_bot, perm voice_video ──
export type CallOutcome = 'answered' | 'booked' | 'order' | 'lead' | 'forwarded' | 'callback' | 'voicemail' | 'cap_reached' | 'disabled' | 'abandoned'
export interface CallItem {
  id: string
  from_number: string | null
  to_number: string | null
  status: 'in_progress' | 'completed' | 'failed'
  outcome: CallOutcome | null
  language: string | null
  started_at: string
  ended_at: string | null
  duration_seconds: number | null
  summary: string | null
  voicemail: boolean
  has_recording: boolean
  followup_status: 'pending' | 'sent' | 'skipped' | 'failed'
  callback_task_id: string | null
  appointment_id: string | null
  order_id: string | null
  deal_id: string | null
  contact: { id: string; name: string | null; phone: string | null } | null
  number: { id: string; label: string | null; phone_number: string } | null
}
export interface CallStats { calls: number; minutes: number; resolved: number; booked: number; handed_off: number; avg_seconds: number }
export interface CallsPage { calls: CallItem[]; next_before: string | null; stats: CallStats | null }
export interface TranscriptLine { role: 'bot' | 'caller' | 'system'; text: string; at: string }
export interface CallDetail {
  call: CallItem & {
    transcript: TranscriptLine[]
    agreed: string | null
    agreed_list: string[]
    handoff_reason: string | null
    forwarded_to: string | null
    followup_error: string | null
    error: string | null
    recording: { url: string; seconds: number | null } | null
    recording_pending: boolean
    /** Null while the summary and the follow-up are still being made. */
    processed_at: string | null
    /** The number a caller with hidden caller ID gave on the phone. */
    caller_phone?: string | null
  }
  contact: { id: string; name: string | null; phone: string | null } | null
  number: { id: string; label: string | null; phone_number: string; business_name: string | null } | null
  appointment: { id: string; starts_at: string; status: string } | null
  task: { id: string; title: string; status: string; assignee_id: string | null } | null
  deal: { id: string; title: string; status: string } | null
  order: { id: string; number: string | number; total: number; currency: string; status: string } | null
}
export interface VoiceNumber {
  id: string
  provider: 'twilio' | 'vonage'
  phone_number: string
  label: string | null
  is_active: boolean
  language: string
  business_name: string | null
  record_calls: boolean
  month?: { calls: number; minutes: number }
}

// ── AI videos (/api/ai-videos/*) — plan allow_ai_videos, perm voice_video ──
export interface VideoCounts { total: number; queued: number; rendering: number; ready: number; sent: number; failed: number; viewed: number }
export interface VideoCampaign {
  id: string
  name: string
  status: 'generating' | 'paused' | 'completed' | 'cancelled'
  delivery: 'video' | 'link'
  send_when_ready: boolean
  total: number
  skipped_quota: number
  created_at: string
  completed_at: string | null
  template: { id: string; name: string; kind: string; provider: string } | null
  counts: VideoCounts
  /** What can be done with it now (lib/voice-video/video/sending.ts of the website). */
  actions?: ('pause' | 'resume' | 'cancel' | 'send_all')[]
  pause_reason?: string | null
  send_blocked_since?: string | null
}
export interface VideoItem {
  id: string
  customer_name: string | null
  phone: string | null
  status: 'queued' | 'rendering' | 'ready' | 'sending' | 'sent' | 'failed' | 'cancelled'
  error: string | null
  views: number
  plays: number
  cta_clicks: number
  first_viewed_at: string | null
  sent_at: string | null
  created_at: string
}

// ── Number health (/api/number-health, /api/messaging-costs) — perm send_quality ──
export interface HealthNumber {
  /** lib/number-state.ts of the website */
  state?: string
  id: string
  name: string | null
  phone_number: string | null
  status: string
  type: 'wa_web' | 'cloud_api'
  severity: 'ok' | 'info' | 'warning' | 'critical'
  quality_rating: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN' | null
  messaging_limit_tier: string | null
  number_status: string | null
  flagged: boolean
  last_checked_at: string | null
  usage: { recipients: number; pct: number | null } | null
  web: { score: number; severity: string; failureRate: number; replyRate: number | null; blockRate: number; reasons: string[] } | null
  warmup: { status: 'active' | 'completed' | 'skipped' | 'paused'; days: number; start_cap: number; target_cap: number; today: { cap: number | null; day: number }; sent_today: number } | null
}
export interface HealthAlert { id: string; instance_id: string | null; kind: string; severity: 'info' | 'warning' | 'critical'; created_at: string; read_at: string | null }
export interface HealthAnswer { numbers: HealthNumber[]; alerts: HealthAlert[]; locked?: boolean; not_migrated?: boolean; access?: { features: Record<string, boolean> } }
export interface CostsAnswer {
  locked?: boolean
  not_migrated?: boolean
  total?: number
  messages?: number
  currency?: string
  budget?: { amount: number | null; block: boolean; alert_pct: number; capped: boolean; remaining: number | null; pct: number | null }
}

// ── Governance (/api/governance/*) ──
export interface SessionRow { id: string; method: string; device: string | null; ip_address: string | null; created_at: string; last_seen_at: string; expires_at: string | null }
export interface SessionsAnswer { mine: SessionRow[]; current: string | null }
export interface Person { id: string; name: string; email?: string | null; role?: string }
export interface AuditEvent {
  id: string
  actor_id: string | null
  actor_label: string | null
  via: 'dashboard' | 'api' | 'mobile' | 'system' | 'agency'
  action: string
  entity_type: string
  entity_id: string | null
  summary: string | null
  ip_address: string | null
  created_at: string
}
export interface AuditAnswer { events: AuditEvent[]; total: number; page: number; limit: number; people: Person[] }
export interface ConsentRecord {
  id: string
  contact_id: string | null
  phone: string | null
  status: 'granted' | 'withdrawn'
  channel: string
  purpose: string
  source: string | null
  law: string | null
  created_at: string
  contact: { id: string; name: string | null; phone: string | null } | null
}
export interface ConsentAnswer { records: ConsentRecord[]; total: number; page: number; limit: number }
export interface ContactPrivacy {
  contact: { id: string; name: string | null; phone: string | null; email: string | null; opted_out: boolean }
  consent: Record<string, { status: 'granted' | 'withdrawn'; at: string }>
  history: { id: string; status: 'granted' | 'withdrawn'; channel: string; purpose: string; source: string | null; law: string | null; created_at: string }[]
}
export interface DataRequest { id: string; contact_id: string | null; contact_label: string | null; kind: 'export' | 'erase' | 'anonymise'; status: 'completed' | 'failed'; requested_by: string | null; created_at: string }
export interface Backup { id: string; status: 'running' | 'ready' | 'failed'; trigger: 'manual' | 'scheduled'; format: 'json' | 'csv'; size_bytes: number | null; error: string | null; created_at: string; finished_at: string | null }
export interface BackupsAnswer { backups: Backup[]; schedule: { backup_schedule: 'off' | 'daily' | 'weekly'; backup_keep: number; backup_next_at: string | null; recycle_bin_days: number } }
export type BinType = 'deal' | 'contact' | 'task' | 'ticket'
export interface BinItem { id: string; entity_type: BinType; entity_id: string; label: string | null; deleted_by: string | null; deleted_at: string; expires_at: string }
export interface WorkspaceLink { id: string; status: 'pending' | 'active' | 'revoked' | 'declined'; role: string; label: string | null; client: { id: string; name: string | null; email: string | null; active: boolean } | null }
export interface WorkspacesAnswer { member?: true; home?: { id: string; name: string | null; email: string | null }; current?: string; agency_enabled?: boolean; clients?: WorkspaceLink[] }

// ── Setup (/api/onboarding/*) ──
export type WizardStep = 'industry' | 'number' | 'contacts' | 'team' | 'template'
export interface Onboarding {
  migrated: boolean
  state: { industry: string | null; completed_at: string | null; dismissed_at: string | null }
  checklist: { id: WizardStep; done: boolean; skipped: boolean }[]
  progress: { done: number; total: number }
  sample: { contacts: number; deals: number }
}
export interface PackCounts { pipelines: number; stages: number; fields: number; tags: number; quick_replies: number; message_templates: number; automations: number; services: number; articles: number }
export interface Pack { id: string; name: string; description: string; icon?: string; accent?: string; counts: PackCounts; install: { status: string; installed_at: string | null } | null }
export interface PlannedItem { kind: string; key: string; label: string; detail?: string; action: 'create' | 'installed' | 'adopt' | 'store' | 'skip'; reason?: 'plan_feature' | 'plan_limit' | 'not_available' }
export interface PackPreview { pack: Pack; items: PlannedItem[]; summary: { create: number; installed: number; adopt: number; store: number; skip: number }; install: { status: string } | null }

// ── Field team (/api/field/*, /api/v1/field/*) ──
export interface CardStats { views: number; saves: number; whatsapp: number; calls: number; emails: number; leads: number; leads_period: number; conversations: number }
export interface BusinessCard { id: string; member_id: string; slug: string; full_name: string; job_title: string | null; company: string | null; photo_url: string | null; phone: string | null; whatsapp: string | null; email: string | null; is_active: boolean; theme_color: string; url: string; stats: CardStats }
export interface CardsAnswer { cards: BusinessCard[]; me: string; can_manage: boolean; days: number }
export interface SerialInfo { serial: string; status: 'unused' | 'registered' | 'void'; scans: number; registered_at: string | null; batch: { id: string; name: string } | null; page: { slug: string; product_name: string } | null }
export interface KioskDevice { id: string; name: string; branch_label: string | null; modes: string[]; paired: boolean; paired_at: string | null; last_seen_at: string | null; online: boolean; is_active: boolean; pair_code: string | null; pair_expires_at: string | null; app_version: string | null }

// ── Support desk ──
export interface KbHit { id: string; title: string; snippet: string; text: string; url: string | null }
export interface CsatStats { responses: number; average: number | null; csat: number | null; nps: number | null }
export interface CsatRow { id: string; kind: 'csat' | 'nps'; score: number | null; comment: string | null; agent_id: string | null; answered_at: string | null; contact: { id: string; name: string | null; phone: string | null } | null; ticket: { id: string; number: number } | null }
export interface CsatAnswer {
  days: number
  overall: CsatStats & { sent: number; answered: number; response_rate: number | null }
  agents: (CsatStats & { agent_id: string | null; sent: number })[]
  latest: CsatRow[]
  people: Person[]
  settings: { survey_kind: 'csat' | 'nps' }
}

// ── Plans (/api/plans, public) ──
export type PublicPlan = { id: string; name: string; description: string | null; price_monthly: number | null; price_yearly: number | null; currency: string | null; is_popular?: boolean; sort_order?: number } & Record<string, unknown>
