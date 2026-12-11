// Industry template packs (#46): the data shape. A pack is static data in the
// repo (lib/onboarding/packs/<id>.ts), written once in en / ar / fr / tr. The
// apply engine (lib/onboarding/apply.ts) installs it in one language through
// the existing CRM / inbox / automation / scheduling / knowledge-base tables.
//
// `key` values are stable identifiers inside a pack: they make apply
// idempotent (template_pack_items.item_key) and must never change once shipped.
// No server-only imports here (the dashboard renders previews from it).

export const PACK_LANGS = ['en', 'ar', 'fr', 'tr'] as const
export type PackLang = (typeof PACK_LANGS)[number]
/** Text in every supported language. */
export type L10n = Record<PackLang, string>

export const PACK_IDS = [
  'real_estate', 'clinic', 'education', 'restaurant', 'car_dealer', 'gym', 'online_store', 'agency', 'salon',
] as const
export type PackId = (typeof PACK_IDS)[number]
export const isPackId = (v: unknown): v is PackId => typeof v === 'string' && (PACK_IDS as readonly string[]).includes(v)

/** Lifecycle stages are fixed (lib/crm/core.ts LIFECYCLE_STAGES); a pack only renames them. */
export type LifecycleKey = 'lead' | 'qualified' | 'customer' | 'repeat' | 'vip' | 'at_risk'

export interface PackStage { name: L10n; color: string; probability: number }
export interface PackPipeline { key: string; name: L10n; currency?: string; stages: PackStage[] }

/** Matches crm_field_definitions (lib/crm/core.ts sanitizeFieldDefinition). */
export interface PackField {
  key: string // ^[a-z0-9_]{1,64}$ — the contacts.variables key
  label: L10n
  type: 'text' | 'number' | 'date' | 'select' | 'currency'
  /** select: options per language (same length / order in every language). */
  options?: Record<PackLang, string[]>
  currency?: string
}

export interface PackTag { key: string; name: L10n }

export interface PackQuickReply { key: string; shortcut: string; title: L10n; message: L10n }

/** A WhatsApp message template draft (Meta review happens in the template assistant). */
export interface PackMessageTemplate {
  key: string
  name: string // ^[a-z0-9_]{1,60}$ — Meta template name
  category: 'MARKETING' | 'UTILITY'
  /** Body with {{1}}, {{2}} … variables. */
  body: L10n
  /** What each variable stands for, in order (shown to the user). */
  variables: L10n[]
}

/**
 * Automation preset — installed through the existing automation flows
 * (lib/automation-engine.ts: keyword trigger, send_message / tag_contact nodes),
 * always inactive so nothing runs before the owner reviews it.
 */
export interface PackAutomation {
  key: string
  name: L10n
  /** Comma-separated keywords per language. */
  keywords: L10n
  reply: L10n
  /** Optional tag (PackTag.key) put on the contact. */
  tag?: string
}

export interface PackService { key: string; name: L10n; description?: L10n; duration_min: number; price: number }

export interface PackArticle { key: string; title: L10n; /** Markdown */ body: L10n }

export interface IndustryPack {
  id: PackId
  version: number
  /** Heroicon name (components/onboarding/PackIcon.tsx maps it). */
  icon: string
  /** Accent colour for the pack card (#RRGGBB). */
  accent: string
  name: L10n
  description: L10n
  pipelines: PackPipeline[]
  fields: PackField[]
  lifecycle: Partial<Record<LifecycleKey, L10n>>
  tags: PackTag[]
  quickReplies: PackQuickReply[]
  messageTemplates: PackMessageTemplate[]
  automations: PackAutomation[]
  /** Appointment services, only for industries that book (empty otherwise). */
  services: PackService[]
  articles: PackArticle[]
}

export type PackItemKind =
  | 'pipeline' | 'field' | 'lifecycle' | 'tag' | 'quick_reply' | 'message_template'
  | 'automation' | 'automation_preset' | 'appointment_service' | 'kb_article'
