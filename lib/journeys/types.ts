// CRM journeys — shared types (browser + server, no imports).

export type NodeKind = 'trigger' | 'wait' | 'condition' | 'action' | 'goal' | 'exit'
export type PaletteGroup = 'triggers' | 'timing' | 'logic' | 'messaging' | 'crm' | 'integrations' | 'outcome'
export type Channel = 'whatsapp' | 'email' | 'sms' | 'instagram'

export type NodeConfig = Record<string, unknown>

export interface JNode {
  id: string
  type: string
  position: { x: number; y: number }
  config: NodeConfig
  /** Optional name shown on the canvas instead of the type label. */
  label?: string
}

export interface JEdge {
  id: string
  source: string
  target: string
  /** Output handle of the source ('next', 'yes'/'no', 'event'/'timeout', A/B variant keys). */
  sourceHandle?: string | null
}

export interface JGraph {
  nodes: JNode[]
  edges: JEdge[]
}

export type EnrolmentStatus = 'active' | 'waiting' | 'completed' | 'converted' | 'exited' | 'failed' | 'cancelled'
export const FINISHED_STATUSES: readonly EnrolmentStatus[] = ['completed', 'converted', 'exited', 'failed', 'cancelled']

/** What a journey knows about the contact it runs for (a DB row, or the sandbox's simulated contact). */
export interface ContactSnap {
  id: string | null
  phone: string
  name: string | null
  email: string | null
  tags: string[]
  lifecycle_stage: string | null
  lead_score: number
  /** Custom fields / variables (contacts.variables). */
  variables: Record<string, unknown>
  opted_out?: boolean
}

/** Account-wide journey settings (journey_settings). */
export interface JourneyAccountSettings {
  max_sends_contact_day: number
  max_sends_contact_week: number
  respect_quiet_hours: boolean
  respect_budget: boolean
  instance_id: string | null
}

export const DEFAULT_ACCOUNT_SETTINGS: JourneyAccountSettings = {
  max_sends_contact_day: 3, max_sends_contact_week: 10, respect_quiet_hours: true, respect_budget: true, instance_id: null,
}

/** Per-journey settings (journeys.settings). */
export interface JourneySettings {
  /** never: one enrolment per contact ever · after_finish: again once the last one finished · always: parallel allowed. */
  reentry: 'never' | 'after_finish' | 'always'
  /** Days to wait after the last enrolment before a contact may enter again (after_finish / always). */
  reentry_cooldown_days: number
  /** Cap on enrolments in total (0 = no cap). */
  max_enrolments: number
  /** Cap on enrolments running at the same time (0 = no cap). */
  max_active: number
  /** Skip contacts who opted out of marketing. */
  skip_opted_out: boolean
  /** Per-journey cap of messages per contact per day (0 = only the account caps). */
  max_sends_contact_day: number
}

export const DEFAULT_JOURNEY_SETTINGS: JourneySettings = {
  reentry: 'after_finish', reentry_cooldown_days: 0, max_enrolments: 0, max_active: 0, skip_opted_out: true, max_sends_contact_day: 0,
}
