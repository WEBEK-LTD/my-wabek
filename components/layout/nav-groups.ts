/**
 * Headings of the "All pages" window of a long section (SubNav).
 * Every item of the section stands under exactly one heading: tests/layout/nav-groups.test.ts.
 */
export const NAV_GROUPS: Record<string, { labelKey: string; hrefs: string[] }[]> = {
  crm: [
    { labelKey: 'navgrp_sales', hrefs: [
      '/dashboard/crm/deals', '/dashboard/crm/pipelines', '/dashboard/quotes', '/dashboard/contracts', '/dashboard/crm/tasks', '/dashboard/my-day', '/dashboard/crm/insights',
    ] },
    { labelKey: 'navgrp_customers', hrefs: [
      '/dashboard/crm/contacts', '/dashboard/crm/companies', '/dashboard/crm/objects', '/dashboard/crm/duplicates', '/dashboard/crm/import', '/dashboard/crm/migration', '/dashboard/crm/settings',
    ] },
    { labelKey: 'navgrp_store', hrefs: [
      '/dashboard/commerce/orders', '/dashboard/commerce/products', '/dashboard/commerce/subscriptions', '/dashboard/commerce/price-lists', '/dashboard/commerce/delivery', '/dashboard/delivery',
      '/dashboard/crm/cod', '/dashboard/crm/receipts', '/dashboard/cart-recovery', '/dashboard/commerce/reports', '/dashboard/commerce/settings', '/dashboard/crm/connectors',
    ] },
    { labelKey: 'navgrp_support', hrefs: [
      '/dashboard/tickets', '/dashboard/csat', '/dashboard/knowledge-base', '/dashboard/warranties', '/dashboard/crm/portal', '/dashboard/channels',
    ] },
    { labelKey: 'navgrp_bookings', hrefs: ['/dashboard/appointments', '/dashboard/queue', '/dashboard/events'] },
    { labelKey: 'navgrp_marketing', hrefs: [
      '/dashboard/crm/ads', '/dashboard/crm/wa-links', '/dashboard/lead-capture', '/dashboard/landing-pages', '/dashboard/auto-campaigns', '/dashboard/email-marketing', '/dashboard/wa-groups',
      '/dashboard/loyalty', '/dashboard/referrals', '/dashboard/reviews', '/dashboard/google-reviews', '/dashboard/growth-settings',
    ] },
    { labelKey: 'navgrp_automation', hrefs: [
      '/dashboard/crm/automations', '/dashboard/crm/sequences', '/dashboard/journeys', '/dashboard/sandbox', '/dashboard/wa-flows', '/dashboard/crm/assignment', '/dashboard/ai-agent',
      '/dashboard/ai-coaching', '/dashboard/voice-bot', '/dashboard/ai-videos', '/dashboard/crm/templates',
    ] },
    { labelKey: 'navgrp_sending', hrefs: ['/dashboard/number-health', '/dashboard/send-rules', '/dashboard/messaging-costs', '/dashboard/template-assistant'] },
    { labelKey: 'navgrp_reports', hrefs: ['/dashboard/reports', '/dashboard/reports/dashboards', '/dashboard/reports/goals', '/dashboard/reports/settings'] },
    { labelKey: 'navgrp_team', hrefs: [
      '/dashboard/crm/shifts', '/dashboard/crm/branches', '/dashboard/field/map', '/dashboard/field/cards', '/dashboard/field/kiosks', '/dashboard/field/warranty-labels', '/dashboard/field/challenges',
    ] },
    { labelKey: 'navgrp_governance', hrefs: ['/dashboard/record-access', '/dashboard/audit-log', '/dashboard/privacy'] },
  ],
}
