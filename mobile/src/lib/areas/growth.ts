// CRM hub cards for: Growth, marketing, portal, partners (track M3).
// Only this track edits this file. Give every card `feature` (plan flag) and `perm` (team group).
// Two documented exceptions: the academy has no team group on the server (any
// member of a plan with allow_academy may learn), and the affiliate program has
// no plan flag (owner-only: `ownerOnly`, members get member_forbidden).
import type { HubItem } from '../hub'

export const GROWTH_HUB: HubItem[] = [
  { key: 'quotes', feature: 'allow_quotes', perm: 'growth', route: '/quotes', icon: 'doc', title: 'gh_quotes', subtitle: 'gh_quotes_sub', tone: 'teal' },
  { key: 'loyalty', feature: 'allow_loyalty', perm: 'growth', route: '/loyalty', icon: 'trophy', title: 'gh_loyalty', subtitle: 'gh_loyalty_sub', tone: 'warning' },
  { key: 'referrals', feature: 'allow_referrals', perm: 'growth', route: '/growth/referrals', icon: 'users', title: 'gh_referrals', subtitle: 'gh_referrals_sub', tone: 'violet' },
  { key: 'auto-campaigns', feature: 'allow_auto_campaigns', perm: 'growth', route: '/growth/campaigns', icon: 'bolt', title: 'gh_auto', subtitle: 'gh_auto_sub', tone: 'success' },
  { key: 'email', feature: 'allow_email_marketing', perm: 'email_marketing', route: '/email', icon: 'mail', title: 'gh_email', subtitle: 'gh_email_sub', tone: 'blue' },
  {
    key: 'reviews', feature: 'allow_google_reviews', perm: 'channels', route: '/reviews', icon: 'star', title: 'gh_reviews', subtitle: 'gh_reviews_sub', tone: 'warning',
    count: { path: '/api/google-reviews', query: () => ({ filter: 'unanswered' }), pick: d => Number((d.stats as { unanswered?: number } | null)?.unanswered) || 0, label: 'gh_n_unanswered' },
  },
  { key: 'leads', feature: ['allow_lead_forms', 'allow_chat_widget'], perm: 'lead_capture', route: '/leads', icon: 'userPlus', title: 'gh_leads', subtitle: 'gh_leads_sub', tone: 'pink' },
  { key: 'links', feature: ['allow_wa_links', 'allow_ads_attribution'], perm: 'ads', route: '/links', icon: 'link', title: 'gh_links', subtitle: 'gh_links_sub', tone: 'teal' },
  { key: 'portal', feature: 'allow_customer_portal', perm: 'portal', route: '/portal', icon: 'globe', title: 'gh_portal', subtitle: 'gh_portal_sub', tone: 'blue' },
  { key: 'apps', feature: 'allow_marketplace', perm: 'apps', route: '/apps', icon: 'grid', title: 'gh_apps', subtitle: 'gh_apps_sub', tone: 'pink' },
  { key: 'academy', feature: 'allow_academy', route: '/academy', icon: 'book', title: 'gh_academy', subtitle: 'gh_academy_sub', tone: 'violet' },
  { key: 'affiliate', ownerOnly: true, route: '/affiliate', icon: 'cash', title: 'gh_affiliate', subtitle: 'gh_affiliate_sub', tone: 'success' },
  { key: 'migration', feature: 'allow_migration_service', perm: 'migration', route: '/migration', icon: 'cloud', title: 'gh_migration', subtitle: 'gh_migration_sub', tone: 'teal' },
]
