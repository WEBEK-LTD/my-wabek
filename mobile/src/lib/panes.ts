// Which screens share the window on a tablet (pure: tests/mobile-ops/layout.test.ts).

/** Points. A tablet is told by its short side, so a phone in landscape is still a phone. */
export function widths(width: number, height: number): { tablet: boolean; rail: boolean; split: boolean } {
  const tablet = Math.min(width, height) >= 600
  return { tablet, rail: tablet && width >= 700, split: tablet && width >= 1000 }
}

export type PaneKey = 'inbox' | 'contacts' | 'tickets' | 'orders' | 'leads' | 'companies' | 'team-chat' | 'support' | 'campaigns' | 'team'

const under = (...roots: string[]) => (p: string) => roots.some(r => p === r || p.startsWith(`${r}/`))
/** `opens`: brings the list up. `keeps`: opened from the list, which stays where it is. */
const PANES: { key: PaneKey; opens: (p: string) => boolean; keeps: (p: string) => boolean }[] = [
  { key: 'inbox', opens: under('/inbox', '/chat'), keeps: under('/contact', '/new-message') },
  { key: 'contacts', opens: under('/contacts'), keeps: under('/contact', '/chat', '/new-message', '/add-contact') },
  { key: 'tickets', opens: under('/tickets'), keeps: under('/contact', '/chat') },
  { key: 'orders', opens: under('/orders'), keeps: under('/contact', '/chat') },
  { key: 'leads', opens: under('/leads'), keeps: under('/contact', '/chat') },
  { key: 'companies', opens: under('/companies'), keeps: under('/contact', '/chat') },
  { key: 'team-chat', opens: under('/team-chat'), keeps: () => false },
  { key: 'support', opens: under('/support'), keeps: () => false },
  { key: 'campaigns', opens: under('/campaigns'), keeps: under('/contact', '/chat') },
  { key: 'team', opens: under('/team'), keeps: () => false },
]

export function paneFor(path: string, now: PaneKey | null): PaneKey | null {
  const cur = PANES.find(p => p.key === now)
  if (cur && (cur.opens(path) || cur.keeps(path))) return cur.key
  return PANES.find(p => p.opens(path))?.key ?? null
}

/** Route names (app/…) whose list is shown at the side while the window is split. */
export const LIST_ROUTES = new Set(['inbox', 'contacts', 'tickets/index', 'orders/index', 'leads/index', 'companies/index', 'team-chat/index', 'support/index', 'campaigns/index', 'team/index'])
/** Screens that use the whole width; the others sit in a column that is easy to read. */
export const WIDE_ROUTES = new Set(['index', 'welcome', 'onboarding', 'login', 'register', 'verify', 'forgot', 'home', 'analytics', 'kiosk', 'chat/[id]', 'team-chat/[id]', 'inbox', 'deals/index', 'crm', 'account'])

export type RailKey = 'home' | 'inbox' | 'tasks' | 'contacts' | 'analytics' | 'numbers' | 'account' | 'crm'
const RAIL: [RailKey, (p: string) => boolean][] = [
  ['home', under('/home', '/notifications')], ['inbox', under('/inbox', '/chat', '/new-message', '/team-chat', '/groups')], ['tasks', under('/tasks', '/task-new')],
  ['contacts', under('/contacts', '/contact', '/add-contact')], ['analytics', under('/analytics')], ['numbers', under('/numbers', '/number-health')],
  ['account', under('/account', '/settings', '/plans', '/support', '/admin', '/security', '/team')],
]
/** Everything else is reached from the CRM hub. A chat opened from the contacts stays there. */
export function railFor(path: string, pane: PaneKey | null): RailKey {
  if (pane === 'contacts') return 'contacts'
  if (pane && !['inbox', 'team-chat', 'support', 'team'].includes(pane)) return 'crm'
  return RAIL.find(([, on]) => on(path))?.[0] ?? 'crm'
}
