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
  count?: { path: string; query?: () => Record<string, string>; pick: (data: Record<string, unknown>) => number; label: Key }
}

const total = (d: Record<string, unknown>) => Number(d.total) || 0
const listLength = (key: string) => (d: Record<string, unknown>) => (Array.isArray(d[key]) ? (d[key] as unknown[]).length : 0)

export const CRM_HUB_ITEMS: HubItem[] = [
  {
    key: 'deals', route: '/deals', icon: 'trend', title: 'hub_deals', subtitle: 'hub_deals_sub', tone: 'teal',
    count: { path: '/api/crm/deals', query: () => ({ status: 'open', limit: '1' }), pick: total, label: 'hub_n_open' },
  },
  {
    key: 'orders', route: '/orders', icon: 'bag', title: 'hub_orders', subtitle: 'hub_orders_sub', tone: 'violet',
    count: { path: '/api/commerce/orders', query: () => ({ status: 'open', limit: '1' }), pick: total, label: 'hub_n_open' },
  },
  {
    key: 'cod', route: '/cod', icon: 'cash', title: 'hub_cod', subtitle: 'hub_cod_sub', tone: 'warning',
    count: { path: '/api/crm/cod/orders', query: () => ({ status: 'waiting' }), pick: total, label: 'hub_n_waiting' },
  },
  {
    key: 'tickets', route: '/tickets', icon: 'ticket', title: 'hub_tickets', subtitle: 'hub_tickets_sub', tone: 'pink',
    count: { path: '/api/crm/tickets', query: () => ({ status: 'active', limit: '1' }), pick: total, label: 'hub_n_active' },
  },
  {
    key: 'appointments', route: '/appointments', icon: 'calendar', title: 'hub_appointments', subtitle: 'hub_appointments_sub', tone: 'blue',
    count: {
      path: '/api/appointments', query: () => dayRange(new Date()),
      pick: d => (Array.isArray(d.appointments) ? (d.appointments as { status: string }[]).filter(a => a.status !== 'cancelled').length : 0),
      label: 'hub_n_today',
    },
  },
  {
    key: 'tasks', route: '/tasks', icon: 'tasks', title: 'hub_tasks', subtitle: 'hub_tasks_sub', tone: 'success',
    count: { path: '/api/crm/tasks', query: () => ({ scope: 'mine', status: 'open' }), pick: listLength('tasks'), label: 'hub_n_open' },
  },
  // Courier route (own delivery): team members who are couriers; others see "not a courier".
  {
    key: 'courier', route: '/courier', icon: 'truck', title: 'hub_courier', subtitle: 'hub_courier_sub', tone: 'teal',
    count: { path: '/api/delivery/me', query: () => ({}), pick: d => (Array.isArray(d.jobs) ? (d.jobs as { status: string }[]).filter(j => ['assigned', 'picked_up', 'on_the_way'].includes(j.status)).length : 0), label: 'hub_n_open' },
  },
]
