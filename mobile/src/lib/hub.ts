// The CRM hub (app/crm.tsx): one card per area, in this order, with an optional live count.
import type { Key } from '@/i18n'
import type { IconName } from '@/components/Icon'
import { dayRange } from './appointments'

export type HubTone = 'teal' | 'violet' | 'warning' | 'success' | 'blue' | 'pink'

export interface HubItem {
  key: string
  /** expo-router path the card opens. */
  route: string
  icon: IconName
  title: Key
  subtitle: Key
  tone: HubTone
  /** Live number on the card: GET `path` with `query()`, `pick` reads it from the answer, `label` frames it ("{n} open"). */
  /** Plan feature flag(s) the card needs (any of them); hidden when the plan lacks it. */
  feature?: string | string[]
  /** Team permission group (lib/team-permissions.ts on the server); hidden when the member has 'none'. */
  perm?: string
  /** Account owners only (members never see it), e.g. the affiliate program. */
  ownerOnly?: boolean
  count?: { path: string; query?: () => Record<string, string>; pick: (data: Record<string, unknown>) => number; label: Key }
}

const total = (d: Record<string, unknown>) => Number(d.total) || 0
const listLength = (key: string) => (d: Record<string, unknown>) => (Array.isArray(d[key]) ? (d[key] as unknown[]).length : 0)

const CORE_HUB_ITEMS: HubItem[] = [
  {
    key: 'deals', feature: 'allow_crm', perm: 'crm', route: '/deals', icon: 'trend', title: 'hub_deals', subtitle: 'hub_deals_sub', tone: 'teal',
    count: { path: '/api/crm/deals', query: () => ({ status: 'open', limit: '1' }), pick: total, label: 'hub_n_open' },
  },
  {
    key: 'orders', feature: 'allow_commerce', perm: 'commerce', route: '/orders', icon: 'bag', title: 'hub_orders', subtitle: 'hub_orders_sub', tone: 'violet',
    count: { path: '/api/commerce/orders', query: () => ({ status: 'open', limit: '1' }), pick: total, label: 'hub_n_open' },
  },
  {
    key: 'cod', feature: 'allow_cod_confirm', perm: 'orders', route: '/cod', icon: 'cash', title: 'hub_cod', subtitle: 'hub_cod_sub', tone: 'warning',
    count: { path: '/api/crm/cod/orders', query: () => ({ status: 'waiting' }), pick: total, label: 'hub_n_waiting' },
  },
  {
    key: 'tickets', feature: 'allow_helpdesk', perm: 'support', route: '/tickets', icon: 'ticket', title: 'hub_tickets', subtitle: 'hub_tickets_sub', tone: 'pink',
    count: { path: '/api/crm/tickets', query: () => ({ status: 'active', limit: '1' }), pick: total, label: 'hub_n_active' },
  },
  {
    key: 'appointments', feature: 'allow_appointments', perm: 'appointments', route: '/appointments', icon: 'calendar', title: 'hub_appointments', subtitle: 'hub_appointments_sub', tone: 'blue',
    count: {
      path: '/api/appointments', query: () => dayRange(new Date()),
      pick: d => (Array.isArray(d.appointments) ? (d.appointments as { status: string }[]).filter(a => a.status !== 'cancelled').length : 0),
      label: 'hub_n_today',
    },
  },
  {
    key: 'tasks', feature: 'allow_crm', perm: 'crm', route: '/tasks', icon: 'tasks', title: 'hub_tasks', subtitle: 'hub_tasks_sub', tone: 'success',
    count: { path: '/api/crm/tasks', query: () => ({ scope: 'mine', status: 'open' }), pick: listLength('tasks'), label: 'hub_n_open' },
  },
  {
    key: 'campaigns', perm: 'campaigns', route: '/campaigns', icon: 'send', title: 'hub_campaigns', subtitle: 'hub_campaigns_sub', tone: 'pink',
  },
  // Courier route (own delivery): team members who are couriers; others see "not a courier".
  {
    key: 'courier', feature: 'allow_delivery', route: '/courier', icon: 'truck', title: 'hub_courier', subtitle: 'hub_courier_sub', tone: 'teal',
    count: { path: '/api/delivery/me', query: () => ({}), pick: d => (Array.isArray(d.jobs) ? (d.jobs as { status: string }[]).filter(j => ['assigned', 'picked_up', 'on_the_way'].includes(j.status)).length : 0), label: 'hub_n_open' },
  },
]

// Feature areas added later each own one file in lib/areas/ (no shared edits).
import { SALES_HUB } from './areas/sales'
import { GROWTH_HUB } from './areas/growth'
import { OPS_HUB } from './areas/ops'
import { INBOX_HUB } from './areas/inbox'

export const CRM_HUB_ITEMS: HubItem[] = [...CORE_HUB_ITEMS, ...INBOX_HUB, ...SALES_HUB, ...GROWTH_HUB, ...OPS_HUB]
