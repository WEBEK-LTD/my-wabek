// Public site: the product's feature groups (/features sections) and the
// homepage pillars that point at them. Data only — no strings (they live in
// locales/public/features.ts and locales/public/home.ts) and no React, so the
// server can import it in getServerSideProps.
//
// `gates` are real plan columns (allow_*): a feature is "available on" the
// plans where at least one of them is true. A feature without gates is part of
// every account and shows no plan hint.
//
// `docs` lists docs slugs in order of preference; the server keeps the first
// one that exists in content/docs/manifest.json (lib/marketing/docs-links.ts),
// so a guide added later is picked up without touching this file.

export interface FeatureDef {
  /** Dictionary keys: f_<id>_t (title) and f_<id>_d (capabilities). */
  id: string
  gates?: string[]
}

export interface FeatureGroupDef {
  /** Anchor on /features and dictionary keys g_<id>_t / g_<id>_d. */
  id: string
  docs: string[]
  features: FeatureDef[]
}

export const FEATURE_GROUPS: FeatureGroupDef[] = [
  {
    id: 'messaging',
    docs: ['guides/inbox'],
    features: [
      { id: 'inbox' },
      { id: 'campaigns' },
      { id: 'contacts' },
      { id: 'chatbot', gates: ['allow_chatbot'] },
    ],
  },
  {
    id: 'number_health',
    docs: ['guides/number-health', 'api/number-health'],
    features: [
      { id: 'health', gates: ['allow_number_health'] },
      { id: 'warmup', gates: ['allow_warmup', 'allow_send_rules'] },
      { id: 'template_assistant', gates: ['allow_template_assistant'] },
      { id: 'send_insights', gates: ['allow_messaging_cost', 'allow_best_send_time', 'allow_ab_tests'] },
    ],
  },
  {
    id: 'crm',
    docs: ['guides/crm-sales', 'guides/crm', 'guides/contacts'],
    features: [
      { id: 'deals', gates: ['allow_crm'] },
      { id: 'tasks', gates: ['allow_crm'] },
      { id: 'profiles', gates: ['allow_crm_customers'] },
      { id: 'scoring', gates: ['allow_lead_scoring', 'allow_crm_dedupe'] },
      { id: 'files', gates: ['allow_contact_files'] },
    ],
  },
  {
    id: 'commerce',
    docs: ['guides/commerce'],
    features: [
      { id: 'orders', gates: ['allow_commerce'] },
      { id: 'cod', gates: ['allow_cod_confirm'] },
      { id: 'price_lists', gates: ['allow_price_lists'] },
      { id: 'receipts', gates: ['allow_receipt_ai'] },
      { id: 'delivery', gates: ['allow_delivery'] },
    ],
  },
  {
    id: 'support',
    docs: ['guides/support-desk', 'guides/helpdesk', 'api/tickets'],
    features: [
      { id: 'tickets', gates: ['allow_helpdesk'] },
      { id: 'kb', gates: ['allow_knowledge_base'] },
      { id: 'csat', gates: ['allow_csat'] },
      { id: 'esign', gates: ['allow_esign'] },
      { id: 'warranties', gates: ['allow_warranties'] },
    ],
  },
  {
    id: 'appointments',
    docs: ['guides/appointments'],
    features: [
      { id: 'booking', gates: ['allow_appointments'] },
      { id: 'deposits', gates: ['allow_booking_deposits'] },
      { id: 'queue', gates: ['allow_queue'] },
      { id: 'events', gates: ['allow_events'] },
      { id: 'gcal', gates: ['allow_google_calendar_sync'] },
    ],
  },
  {
    id: 'growth',
    docs: ['guides/growth', 'guides/link-tracking'],
    features: [
      { id: 'quotes', gates: ['allow_quotes'] },
      { id: 'loyalty', gates: ['allow_loyalty'] },
      { id: 'referrals', gates: ['allow_referrals'] },
      { id: 'reviews', gates: ['allow_review_requests'] },
      { id: 'auto_campaigns', gates: ['allow_auto_campaigns'] },
      { id: 'cart', gates: ['allow_cart_recovery'] },
      { id: 'links' },
    ],
  },
  {
    id: 'channels',
    docs: ['guides/channels'],
    features: [
      { id: 'omnichannel', gates: ['allow_omnichannel'] },
      { id: 'email', gates: ['allow_email_marketing'] },
      { id: 'groups', gates: ['allow_wa_groups', 'allow_wa_newsletters'] },
      { id: 'google_reviews', gates: ['allow_google_reviews'] },
    ],
  },
  {
    id: 'automation',
    docs: ['guides/automation'],
    features: [
      { id: 'rules', gates: ['allow_deal_automation'] },
      { id: 'routing', gates: ['allow_lead_assignment', 'allow_routing_rules', 'allow_shifts'] },
      { id: 'sequences', gates: ['allow_sequences'] },
      { id: 'noreply', gates: ['allow_noreply_alerts'] },
      { id: 'team_chat', gates: ['allow_team_chat'] },
    ],
  },
  {
    id: 'journeys',
    docs: ['guides/journeys'],
    features: [
      { id: 'journeys', gates: ['allow_journeys'] },
      { id: 'sandbox', gates: ['allow_flow_sandbox'] },
      { id: 'pages', gates: ['allow_landing_pages'] },
    ],
  },
  {
    id: 'ai',
    docs: ['guides/ai-agent'],
    features: [
      { id: 'assistant', gates: ['allow_ai'] },
      { id: 'agent', gates: ['allow_ai_agent'] },
      { id: 'insights', gates: ['allow_ai_summary', 'allow_ai_extraction', 'allow_ai_sentiment', 'allow_ai_transcription', 'allow_ai_translation'] },
      { id: 'tone', gates: ['allow_ai_tone', 'allow_ai_coaching'] },
      { id: 'voice_bot', gates: ['allow_voice_bot'] },
      { id: 'videos', gates: ['allow_ai_videos'] },
    ],
  },
  {
    id: 'reports',
    docs: ['guides/reports'],
    features: [
      { id: 'analytics', gates: ['allow_analytics'] },
      { id: 'dashboards', gates: ['allow_sales_reports', 'allow_advanced_reports', 'allow_custom_dashboards'] },
      { id: 'goals', gates: ['allow_sales_goals'] },
      { id: 'brief', gates: ['allow_morning_brief', 'allow_weekly_report'] },
      { id: 'bi', gates: ['allow_bi_connectors'] },
    ],
  },
  {
    id: 'b2b',
    docs: ['guides/b2b-insights', 'guides/b2b', 'api/crm-companies'],
    features: [
      { id: 'companies', gates: ['allow_companies'] },
      { id: 'branches', gates: ['allow_branches'] },
      { id: 'objects', gates: ['allow_custom_objects'] },
      { id: 'churn', gates: ['allow_churn_forecast', 'allow_rfm'] },
      { id: 'photo', gates: ['allow_photo_reco'] },
    ],
  },
  {
    id: 'onboarding',
    docs: ['guides/setup-and-templates'],
    features: [
      { id: 'setup', gates: ['allow_industry_templates'] },
      { id: 'forms', gates: ['allow_lead_forms'] },
      { id: 'widget', gates: ['allow_wa_button', 'allow_chat_widget'] },
      { id: 'wa_flows', gates: ['allow_wa_flows'] },
    ],
  },
  {
    id: 'governance',
    docs: ['guides/governance'],
    features: [
      { id: 'roles' },
      { id: 'scopes', gates: ['allow_record_scopes'] },
      { id: 'audit', gates: ['allow_audit_log', 'allow_audit_export'] },
      { id: 'privacy', gates: ['allow_privacy_center'] },
      { id: 'backups', gates: ['allow_backups', 'allow_retention_policies'] },
      { id: 'sso', gates: ['allow_sso', 'allow_login_security'] },
      { id: 'agency', gates: ['allow_agency_mode'] },
    ],
  },
  {
    id: 'field',
    docs: ['guides/field-team'],
    features: [
      { id: 'map', gates: ['allow_field_map'] },
      { id: 'kiosk', gates: ['allow_kiosk'] },
      { id: 'labels', gates: ['allow_warranty_labels'] },
      { id: 'cards', gates: ['allow_business_cards'] },
      { id: 'challenges', gates: ['allow_team_challenges'] },
    ],
  },
  {
    id: 'portal',
    docs: ['guides/customer-portal'],
    features: [
      { id: 'portal', gates: ['allow_customer_portal'] },
      { id: 'extension', gates: ['allow_chrome_extension'] },
    ],
  },
  {
    id: 'platform',
    docs: ['integrations/connectors'],
    features: [
      { id: 'api', gates: ['allow_api_access'] },
      { id: 'integrations', gates: ['allow_store_connectors', 'allow_shipping_connectors', 'allow_accounting_connectors', 'allow_crm_connectors', 'allow_zapier_make', 'allow_google_sheets'] },
      { id: 'marketplace', gates: ['allow_marketplace'] },
      { id: 'migration', gates: ['allow_migration_service'] },
      { id: 'academy', gates: ['allow_academy', 'allow_savings_widget'] },
      { id: 'white_label', gates: ['allow_white_label', 'allow_reseller', 'allow_sub_accounts'] },
    ],
  },
  {
    id: 'mobile',
    docs: ['guides/mobile-app', 'guides/mobile'],
    features: [
      { id: 'm_chats' },
      { id: 'm_crm' },
      { id: 'm_ops' },
      { id: 'm_secure' },
    ],
  },
]

/** Homepage pillars: each opens a section of /features (`group`) and that group's guide. */
export interface PillarDef { id: string; group: string }

export const HOME_PILLARS: PillarDef[] = [
  { id: 'whatsapp', group: 'messaging' },
  { id: 'crm', group: 'crm' },
  { id: 'commerce', group: 'commerce' },
  { id: 'support', group: 'support' },
  { id: 'growth', group: 'growth' },
  { id: 'channels', group: 'channels' },
  { id: 'ai', group: 'ai' },
  { id: 'automation', group: 'automation' },
  { id: 'reports', group: 'reports' },
  { id: 'field', group: 'field' },
  { id: 'governance', group: 'governance' },
  { id: 'mobile', group: 'mobile' },
]

/** Docs slug per feature group (null = no guide yet), resolved on the server. */
export type GroupDocs = Record<string, string | null>

/** Docs URL for a slug in the site language (Arabic docs for Arabic, English otherwise; see components/docs/lib/manifest.ts). */
export const docsPath = (lang: string, slug: string) => `${lang === 'ar' ? '/docs' : '/en/docs'}/${slug}`

/** Plan columns as returned by GET /api/plans. */
type PlanLike = { name: string; [column: string]: unknown }

/**
 * Plans that include a feature, from the live plan columns: 'all' when every
 * plan does, the plan names otherwise, null when no hint can be given (no gates,
 * columns not published, or no plan includes it).
 */
export function availableOn(plans: PlanLike[], gates?: string[]): 'all' | string[] | null {
  if (!gates?.length || !plans.length) return null
  if (!plans.some(p => gates.some(g => typeof p[g] === 'boolean'))) return null
  const names = plans.filter(p => gates.some(g => p[g] === true)).map(p => p.name)
  if (!names.length) return null
  return names.length === plans.length ? 'all' : names
}
