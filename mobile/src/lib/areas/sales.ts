// CRM hub cards for: Sales, automation, insights, reports, journeys (track M2).
// Only this track edits this file. Give every card `feature` (plan flag) and `perm` (team group).
import type { HubItem } from '../hub'

const listLength = (key: string, keep?: (x: Record<string, unknown>) => boolean) => (d: Record<string, unknown>) =>
  (Array.isArray(d[key]) ? (d[key] as Record<string, unknown>[]).filter(x => !keep || keep(x)).length : 0)

export const SALES_HUB: HubItem[] = [
  { key: 's_reports', feature: 'allow_sales_reports', perm: 'reports', route: '/reports', icon: 'chart', title: 'hub_s_reports', subtitle: 'hub_s_reports_sub', tone: 'blue' },
  // The morning brief and the commission statement are personal: the server lets any person of the
  // account read their own (requirePerson), so this card has no team permission group.
  { key: 's_brief', feature: 'allow_morning_brief', route: '/reports/brief', icon: 'sun', title: 'hub_s_brief', subtitle: 'hub_s_brief_sub', tone: 'warning' },
  {
    key: 's_automation', feature: ['allow_deal_automation', 'allow_lead_assignment', 'allow_noreply_alerts', 'allow_routing_rules'], perm: 'crm_automation',
    route: '/automation', icon: 'bolt', title: 'hub_s_automation', subtitle: 'hub_s_automation_sub', tone: 'violet',
    count: { path: '/api/crm/automation/rules', pick: listLength('rules', r => r.is_active === true), label: 'hub_n_active' },
  },
  {
    key: 's_sequences', feature: 'allow_sequences', perm: 'crm_automation', route: '/sequences', icon: 'send', title: 'hub_s_sequences', subtitle: 'hub_s_sequences_sub', tone: 'teal',
    count: { path: '/api/crm/automation/sequences', pick: d => (Array.isArray(d.sequences) ? (d.sequences as { counts?: { active?: number } }[]).reduce((s, x) => s + (x.counts?.active || 0), 0) : 0), label: 'hub_n_active' },
  },
  { key: 's_insights', feature: ['allow_churn_forecast', 'allow_rfm', 'allow_photo_reco'], perm: 'insights', route: '/insights', icon: 'sparkle', title: 'hub_s_insights', subtitle: 'hub_s_insights_sub', tone: 'pink' },
  { key: 's_companies', feature: 'allow_companies', perm: 'b2b', route: '/companies', icon: 'building', title: 'hub_s_companies', subtitle: 'hub_s_companies_sub', tone: 'blue' },
  { key: 's_branches', feature: 'allow_branches', perm: 'b2b', route: '/branches', icon: 'pin', title: 'hub_s_branches', subtitle: 'hub_s_branches_sub', tone: 'success' },
  {
    key: 's_objects', feature: 'allow_custom_objects', perm: 'b2b', route: '/objects', icon: 'grid', title: 'hub_s_objects', subtitle: 'hub_s_objects_sub', tone: 'violet',
    count: { path: '/api/crm/objects', pick: d => (Array.isArray(d.types) ? (d.types as { records_count?: number }[]).reduce((s, x) => s + (x.records_count || 0), 0) : 0), label: 'hub_n_records' },
  },
  {
    key: 's_journeys', feature: 'allow_journeys', perm: 'journeys', route: '/journeys', icon: 'flag', title: 'hub_s_journeys', subtitle: 'hub_s_journeys_sub', tone: 'teal',
    count: { path: '/api/journeys', pick: listLength('journeys', j => j.status === 'active'), label: 'hub_n_active' },
  },
  { key: 's_pages', feature: 'allow_landing_pages', perm: 'journeys', route: '/journeys/pages', icon: 'link', title: 'hub_s_pages', subtitle: 'hub_s_pages_sub', tone: 'pink' },
]
