import type { ElementType } from 'react'
import {
  HomeIcon, ChatBubbleLeftRightIcon, UserGroupIcon, PaperAirplaneIcon,
  CpuChipIcon, ChartBarIcon, PuzzlePieceIcon, AdjustmentsHorizontalIcon,
  UsersIcon, CreditCardIcon, BuildingStorefrontIcon, LifebuoyIcon,
  DocumentDuplicateIcon, Cog6ToothIcon, SparklesIcon, MagnifyingGlassCircleIcon,
  ClipboardDocumentListIcon, SignalIcon, CubeIcon, BanknotesIcon, EnvelopeIcon,
  BriefcaseIcon,
} from '@heroicons/react/24/outline'

export interface NavItem {
  href: string
  /** i18n key (lib/i18n.ts) */
  labelKey: string
  /** Plan feature flag (or several: one is enough); the item is shown locked and the page gated when false. */
  feature?: string | string[]
  /** Extra route prefixes that count as this item (e.g. legacy in-app pages). */
  match?: string[]
  /** Match `href` exactly instead of as a prefix. */
  exact?: boolean
  /** Hidden for accounts installed through Wix (billing is handled by Wix). */
  hideForWix?: boolean
  /** Opens outside the app shell (public page). */
  external?: boolean
}

export interface NavSection {
  id: string
  labelKey: string
  icon: ElementType
  items: NavItem[]
  /** Live counter shown on the section ("inbox" = unread conversations). */
  badge?: 'inbox'
}

/* ── Customer dashboard: 8 primary sections ──────────────── */
export const DASHBOARD_SECTIONS: NavSection[] = [
  {
    id: 'home', labelKey: 'nav_home', icon: HomeIcon,
    items: [
      { href: '/dashboard', labelKey: 'sub_overview', exact: true },
      // 5-minute setup wizard (crm/onboarding)
      { href: '/dashboard/setup', labelKey: 'sub_setup' },
    ],
  },
  {
    id: 'inbox', labelKey: 'nav_inbox', icon: ChatBubbleLeftRightIcon, badge: 'inbox',
    items: [
      { href: '/dashboard/chat', labelKey: 'sub_inbox' },
      // Internal team chat (crm/automation)
      { href: '/dashboard/team-chat', labelKey: 'sub_team_chat', feature: 'allow_team_chat' },
    ],
  },
  {
    id: 'contacts', labelKey: 'nav_contacts', icon: UserGroupIcon,
    items: [
      { href: '/dashboard/contacts', labelKey: 'sub_all_contacts' },
      { href: '/dashboard/segments', labelKey: 'sub_segments' },
    ],
  },
  {
    // CRM group: other CRM features append their items here.
    id: 'crm', labelKey: 'nav_crm', icon: BriefcaseIcon,
    items: [
      { href: '/dashboard/crm/deals', labelKey: 'sub_crm_deals', feature: 'allow_crm' },
      { href: '/dashboard/crm/pipelines', labelKey: 'sub_crm_pipelines', feature: 'allow_crm' },
      // crm/support
      { href: '/dashboard/tickets', labelKey: 'sub_crm_tickets', feature: 'allow_helpdesk' },
      { href: '/dashboard/csat', labelKey: 'sub_crm_csat', feature: 'allow_csat' },
      { href: '/dashboard/knowledge-base', labelKey: 'sub_crm_kb', feature: 'allow_knowledge_base' },
      { href: '/dashboard/contracts', labelKey: 'sub_crm_contracts', feature: 'allow_esign' },
      { href: '/dashboard/warranties', labelKey: 'sub_crm_warranties', feature: 'allow_warranties' },
      { href: '/dashboard/crm/cod', labelKey: 'sub_crm_cod', feature: 'allow_cod_confirm' },
      { href: '/dashboard/crm/receipts', labelKey: 'sub_crm_receipts', feature: 'allow_receipt_ai' },
      { href: '/dashboard/crm/ads', labelKey: 'sub_crm_ads', feature: 'allow_ads_attribution' },
      { href: '/dashboard/crm/wa-links', labelKey: 'sub_crm_wa_links', feature: 'allow_wa_links' },
      { href: '/dashboard/commerce/orders', labelKey: 'sub_commerce_orders', feature: 'allow_commerce' },
      { href: '/dashboard/commerce/products', labelKey: 'sub_commerce_products', feature: 'allow_commerce' },
      { href: '/dashboard/commerce/subscriptions', labelKey: 'sub_commerce_subscriptions', feature: 'allow_commerce' },
      { href: '/dashboard/commerce/delivery', labelKey: 'sub_commerce_delivery', feature: 'allow_commerce' },
      { href: '/dashboard/commerce/price-lists', labelKey: 'sub_commerce_price_lists', feature: 'allow_price_lists' },
      { href: '/dashboard/commerce/reports', labelKey: 'sub_commerce_reports', feature: 'allow_commerce' },
      { href: '/dashboard/commerce/settings', labelKey: 'sub_commerce_settings', feature: 'allow_commerce' },
      { href: '/dashboard/crm/connectors', labelKey: 'sub_crm_connectors' },
      { href: '/dashboard/crm/import', labelKey: 'sub_crm_import' },
      { href: '/dashboard/quotes', labelKey: 'sub_quotes', feature: 'allow_quotes' },
      { href: '/dashboard/loyalty', labelKey: 'sub_loyalty', feature: 'allow_loyalty' },
      { href: '/dashboard/referrals', labelKey: 'sub_referrals', feature: 'allow_referrals' },
      { href: '/dashboard/reviews', labelKey: 'sub_reviews', feature: 'allow_review_requests' },
      { href: '/dashboard/auto-campaigns', labelKey: 'sub_auto_campaigns', feature: 'allow_auto_campaigns' },
      { href: '/dashboard/cart-recovery', labelKey: 'sub_cart_recovery', feature: 'allow_cart_recovery' },
      { href: '/dashboard/growth-settings', labelKey: 'sub_growth_settings' },
      { href: '/dashboard/crm/contacts', labelKey: 'sub_crm_contacts', feature: 'allow_crm_customers' },
      { href: '/dashboard/crm/tasks', labelKey: 'sub_crm_tasks', feature: 'allow_crm_customers' },
      { href: '/dashboard/crm/duplicates', labelKey: 'sub_crm_duplicates', feature: 'allow_crm_dedupe' },
      { href: '/dashboard/crm/settings', labelKey: 'sub_crm_settings', feature: 'allow_crm_customers' },
      // Number health, warm-up, send rules, messaging cost, template assistant (crm/number-health)
      { href: '/dashboard/number-health', labelKey: 'sub_number_health' },
      { href: '/dashboard/send-rules', labelKey: 'sub_send_rules' },
      { href: '/dashboard/messaging-costs', labelKey: 'sub_messaging_costs' },
      { href: '/dashboard/template-assistant', labelKey: 'sub_template_assistant' },
      // Scheduling (crm/appointments)
      { href: '/dashboard/appointments', labelKey: 'sub_appointments', feature: 'allow_appointments' },
      { href: '/dashboard/queue', labelKey: 'sub_queue', feature: 'allow_queue' },
      { href: '/dashboard/events', labelKey: 'sub_events', feature: 'allow_events' },
      // Reports (crm/reports)
      { href: '/dashboard/reports', labelKey: 'sub_reports', feature: 'allow_sales_reports', exact: true },
      { href: '/dashboard/reports/dashboards', labelKey: 'sub_report_dashboards', feature: 'allow_custom_dashboards' },
      { href: '/dashboard/reports/goals', labelKey: 'sub_sales_goals', feature: 'allow_sales_goals' },
      { href: '/dashboard/my-day', labelKey: 'sub_my_day', feature: 'allow_morning_brief' },
      { href: '/dashboard/reports/settings', labelKey: 'sub_report_settings', feature: 'allow_weekly_report' },
      // Channels, email marketing, WhatsApp groups, Google reviews (crm/channels)
      { href: '/dashboard/channels', labelKey: 'sub_channels', feature: 'allow_omnichannel' },
      { href: '/dashboard/email-marketing', labelKey: 'sub_email_marketing', feature: 'allow_email_marketing' },
      { href: '/dashboard/wa-groups', labelKey: 'sub_wa_groups', feature: 'allow_wa_groups' },
      { href: '/dashboard/google-reviews', labelKey: 'sub_google_reviews', feature: 'allow_google_reviews' },
      // Onboarding, website lead capture, WhatsApp Flows (crm/onboarding)
      { href: '/dashboard/crm/templates', labelKey: 'sub_industry_templates', feature: 'allow_industry_templates' },
      { href: '/dashboard/lead-capture', labelKey: 'sub_lead_capture', feature: 'allow_lead_forms' },
      { href: '/dashboard/wa-flows', labelKey: 'sub_wa_flows', feature: 'allow_wa_flows' },
      // AI sales agent, review queue, AI settings, tone; reply coaching (crm/ai)
      { href: '/dashboard/ai-agent', labelKey: 'sub_ai_agent' },
      { href: '/dashboard/ai-coaching', labelKey: 'sub_ai_coaching', feature: 'allow_ai_coaching' },
      // Governance (crm/governance): record access, audit trail, privacy & consent
      { href: '/dashboard/record-access', labelKey: 'sub_record_access', feature: 'allow_record_scopes' },
      { href: '/dashboard/audit-log', labelKey: 'sub_audit_log', feature: 'allow_audit_log' },
      { href: '/dashboard/privacy', labelKey: 'sub_privacy', feature: 'allow_privacy_center' },
      // CRM automation (crm/automation)
      { href: '/dashboard/crm/automations', labelKey: 'sub_crm_automations', feature: 'allow_deal_automation' },
      { href: '/dashboard/crm/sequences', labelKey: 'sub_crm_sequences', feature: 'allow_sequences' },
      { href: '/dashboard/crm/assignment', labelKey: 'sub_crm_assignment', feature: 'allow_lead_assignment' },
      // Availability works with each of these; only the schedules need allow_shifts (the page locks them).
      { href: '/dashboard/crm/shifts', labelKey: 'sub_crm_shifts', feature: ['allow_lead_assignment', 'allow_routing_rules', 'allow_shifts', 'allow_team_chat'] },
      // Insights & B2B (crm/insights-b2b)
      { href: '/dashboard/crm/insights', labelKey: 'sub_crm_insights', feature: 'allow_churn_forecast' },
      { href: '/dashboard/crm/companies', labelKey: 'sub_crm_companies', feature: 'allow_companies' },
      { href: '/dashboard/crm/objects', labelKey: 'sub_crm_objects', feature: 'allow_custom_objects' },
      { href: '/dashboard/crm/branches', labelKey: 'sub_crm_branches', feature: 'allow_branches' },
      // Own delivery (crm/delivery-mobile)
      { href: '/dashboard/delivery', labelKey: 'sub_delivery', feature: 'allow_delivery' },
      // Customer portal (crm/extension-portal)
      { href: '/dashboard/crm/portal', labelKey: 'sub_customer_portal', feature: 'allow_customer_portal' },
      // Journeys, sandbox, landing pages (crm/journeys)
      { href: '/dashboard/journeys', labelKey: 'sub_journeys', feature: 'allow_journeys' },
      { href: '/dashboard/sandbox', labelKey: 'sub_sandbox', feature: 'allow_flow_sandbox' },
      { href: '/dashboard/landing-pages', labelKey: 'sub_landing_pages', feature: 'allow_landing_pages' },
      // Field team (crm/field-team)
      { href: '/dashboard/field/map', labelKey: 'sub_field_map', feature: 'allow_field_map' },
      { href: '/dashboard/field/cards', labelKey: 'sub_field_cards', feature: 'allow_business_cards' },
      { href: '/dashboard/field/kiosks', labelKey: 'sub_field_kiosks', feature: 'allow_kiosk' },
      { href: '/dashboard/field/warranty-labels', labelKey: 'sub_field_labels', feature: 'allow_warranty_labels' },
      { href: '/dashboard/field/challenges', labelKey: 'sub_field_challenges', feature: 'allow_team_challenges' },
      // Voice & video (crm/voice-video)
      { href: '/dashboard/voice-bot', labelKey: 'sub_voice_bot', feature: 'allow_voice_bot' },
      { href: '/dashboard/ai-videos', labelKey: 'sub_ai_videos', feature: 'allow_ai_videos' },
      // Migration service (crm/whitelabel-migrate)
      { href: '/dashboard/crm/migration', labelKey: 'sub_migration', feature: 'allow_migration_service' },
    ],
  },
  {
    id: 'campaigns', labelKey: 'nav_campaigns', icon: PaperAirplaneIcon,
    items: [
      { href: '/dashboard/campaigns', labelKey: 'sub_campaigns' },
      { href: '/dashboard/otp', labelKey: 'sub_otp' },
    ],
  },
  {
    id: 'automation', labelKey: 'nav_automation', icon: CpuChipIcon,
    items: [
      { href: '/dashboard/chatbot', labelKey: 'sub_chatbot', feature: 'allow_chatbot' },
      { href: '/dashboard/automation', labelKey: 'sub_flows', feature: 'allow_automation' },
      { href: '/dashboard/ai', labelKey: 'sub_ai' },
      { href: '/dashboard/quick-replies', labelKey: 'sub_quick_replies' },
    ],
  },
  {
    id: 'reports', labelKey: 'nav_reports', icon: ChartBarIcon,
    items: [
      { href: '/dashboard/analytics', labelKey: 'sub_analytics', feature: 'allow_analytics' },
      // API / system send logs with failure reasons (logs/message-logs)
      { href: '/dashboard/logs', labelKey: 'sub_message_logs', feature: 'allow_message_logs' },
    ],
  },
  {
    id: 'integrations', labelKey: 'nav_integrations', icon: PuzzlePieceIcon,
    items: [
      { href: '/dashboard/instances', labelKey: 'sub_numbers' },
      { href: '/dashboard/integrations', labelKey: 'sub_webhooks', feature: 'allow_api_access' },
      { href: '/dashboard/wix', labelKey: 'sub_wix' },
      { href: '/dashboard/whmcs', labelKey: 'sub_whmcs' },
      { href: '/dashboard/api-keys', labelKey: 'sub_api_keys', feature: 'allow_api_access' },
      { href: '/dashboard/links', labelKey: 'sub_links' },
      // Zapier / Make REST hooks + Google Sheets sync (crm/channels)
      { href: '/dashboard/zapier', labelKey: 'sub_zapier', feature: 'allow_zapier_make' },
      // Apps marketplace (crm/platform-growth)
      { href: '/dashboard/marketplace', labelKey: 'sub_marketplace', feature: 'allow_marketplace' },
    ],
  },
  {
    id: 'settings', labelKey: 'nav_settings', icon: AdjustmentsHorizontalIcon,
    items: [
      { href: '/dashboard/settings', labelKey: 'sub_account' },
      { href: '/dashboard/team', labelKey: 'sub_team' },
      { href: '/dashboard/sub-accounts', labelKey: 'sub_sub_accounts', feature: 'allow_sub_accounts' },
      { href: '/dashboard/billing', labelKey: 'sub_billing', hideForWix: true },
      { href: '/dashboard/white-label', labelKey: 'sub_white_label', feature: 'allow_white_label' },
      { href: '/dashboard/reseller', labelKey: 'sub_reseller', feature: 'allow_reseller' },
      // Governance (crm/governance): login security, backups & retention, agency workspaces
      { href: '/dashboard/security', labelKey: 'sub_login_security' },
      { href: '/dashboard/backups', labelKey: 'sub_backups', feature: 'allow_backups' },
      { href: '/dashboard/workspaces', labelKey: 'sub_workspaces' },
      // Affiliate program + academy (crm/platform-growth)
      { href: '/dashboard/affiliate', labelKey: 'sub_affiliate' },
      { href: '/dashboard/academy', labelKey: 'sub_academy', feature: 'allow_academy' },
      { href: '/dashboard/notifications', labelKey: 'sub_notifications' },
      // Chrome extension for WhatsApp Web (crm/extension-portal)
      { href: '/dashboard/extension', labelKey: 'sub_chrome_extension', feature: 'allow_chrome_extension' },
      { href: '/dashboard/support', labelKey: 'sub_support' },
      // Public developer docs; the legacy in-app page still belongs to this section.
      { href: '/docs', labelKey: 'sub_docs', external: true, match: ['/dashboard/docs'] },
    ],
  },
]

/* ── Platform admin ─────────────────────────────────────── */
export const ADMIN_SECTIONS: NavSection[] = [
  {
    id: 'overview', labelKey: 'admin_overview', icon: HomeIcon,
    items: [
      { href: '/admin', labelKey: 'admin_dashboard', exact: true },
      { href: '/admin/analytics', labelKey: 'admin_analytics' },
    ],
  },
  { id: 'users', labelKey: 'admin_users', icon: UsersIcon, items: [{ href: '/admin/users', labelKey: 'admin_users' }] },
  {
    id: 'plans', labelKey: 'admin_plans', icon: CreditCardIcon,
    items: [
      { href: '/admin/plans', labelKey: 'admin_plans' },
      // Platform growth (crm/platform-growth)
      { href: '/admin/trial', labelKey: 'admin_trial' },
    ],
  },
  {
    id: 'billing', labelKey: 'admin_billing', icon: BanknotesIcon,
    items: [
      { href: '/admin/subscriptions', labelKey: 'admin_subscriptions' },
      { href: '/admin/invoices', labelKey: 'admin_invoices' },
    ],
  },
  {
    id: 'resellers', labelKey: 'admin_resellers', icon: BuildingStorefrontIcon,
    items: [
      { href: '/admin/resellers', labelKey: 'admin_resellers' },
      { href: '/admin/payouts', labelKey: 'admin_payouts' },
      // Platform growth (crm/platform-growth)
      { href: '/admin/affiliates', labelKey: 'admin_affiliates' },
      { href: '/admin/marketplace', labelKey: 'admin_marketplace' },
      { href: '/admin/academy', labelKey: 'admin_academy' },
    ],
  },
  { id: 'support', labelKey: 'admin_support', icon: LifebuoyIcon, items: [{ href: '/admin/support', labelKey: 'admin_tickets' }, { href: '/admin/migrations', labelKey: 'admin_migrations' }] },
  { id: 'addons', labelKey: 'admin_addons', icon: CubeIcon, items: [{ href: '/admin/addons', labelKey: 'admin_addons' }] },
  { id: 'wa-templates', labelKey: 'admin_wa_templates', icon: DocumentDuplicateIcon, items: [{ href: '/admin/wa-templates', labelKey: 'admin_wa_templates' }] },
  { id: 'messaging-rates', labelKey: 'admin_messaging_rates', icon: BanknotesIcon, items: [{ href: '/admin/messaging-rates', labelKey: 'admin_messaging_rates' }] },
  {
    id: 'email', labelKey: 'admin_email', icon: EnvelopeIcon,
    items: [
      { href: '/admin/email-templates', labelKey: 'admin_email_templates' },
      { href: '/admin/email-broadcasts', labelKey: 'admin_email_broadcasts' },
    ],
  },
  {
    id: 'settings', labelKey: 'admin_settings', icon: Cog6ToothIcon,
    items: [
      { href: '/admin/settings', labelKey: 'admin_platform' },
      { href: '/admin/whatsapp', labelKey: 'admin_system_whatsapp' },
      { href: '/admin/platform-keys', labelKey: 'admin_platform_keys' },
    ],
  },
  { id: 'ai', labelKey: 'admin_ai', icon: SparklesIcon, items: [{ href: '/admin/ai-settings', labelKey: 'admin_ai' }] },
  { id: 'seo', labelKey: 'admin_seo', icon: MagnifyingGlassCircleIcon, items: [{ href: '/admin/seo', labelKey: 'admin_seo' }] },
  { id: 'logs', labelKey: 'admin_logs', icon: ClipboardDocumentListIcon, items: [{ href: '/admin/logs', labelKey: 'admin_logs' }] },
  { id: 'status', labelKey: 'admin_status', icon: SignalIcon, items: [{ href: '/admin/service-status', labelKey: 'admin_status' }] },
]

/* ── Matching helpers ───────────────────────────────────── */

function matchesPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(prefix + '/')
}

export function isItemActive(item: NavItem, pathname: string): boolean {
  if (item.exact ? pathname === item.href : matchesPrefix(pathname, item.href)) return true
  return !!item.match?.some(m => matchesPrefix(pathname, m))
}

/** Active section + item for a route (longest matching href wins). */
export function findActive(sections: NavSection[], pathname: string): { section?: NavSection; item?: NavItem } {
  let best: { section?: NavSection; item?: NavItem; len: number } = { len: -1 }
  for (const section of sections) {
    for (const item of section.items) {
      if (isItemActive(item, pathname) && item.href.length > best.len) best = { section, item, len: item.href.length }
    }
  }
  return { section: best.section, item: best.item }
}

export interface ItemVisibility {
  features?: Record<string, unknown>
  isWix?: boolean
}

export function isItemVisible(item: NavItem, { isWix }: ItemVisibility): boolean {
  return !(item.hideForWix && isWix)
}

/** Locked = the plan explicitly turns the feature off (unknown flags are allowed). */
export function isItemLocked(item: NavItem, { features }: ItemVisibility): boolean {
  return !!item.feature && !!features && [item.feature].flat().every(f => features[f] === false)
}
