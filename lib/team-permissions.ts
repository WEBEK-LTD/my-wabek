// Team member permissions — shared by the server (lib/auth.ts) and the dashboard UI.
// No server-only imports here.
//
// Every dashboard section has one level per member: none (hidden) · view · edit.
// The account owner always has everything. Billing, team management, sub-accounts,
// white label and reseller stay owner-only (see OWNER_ONLY_HREFS).

export type PermLevel = 'none' | 'view' | 'edit'
export type MemberRoleName = 'admin' | 'agent' | 'viewer'

export const PERM_GROUPS = [
  'inbox',        // Chats, quick replies
  'contacts',     // Contacts, segments
  'campaigns',    // Campaigns, OTP
  'automation',   // Chatbot, flows, AI
  'analytics',    // Reports
  'numbers',      // WhatsApp numbers
  'integrations', // Webhooks, API keys, Wix, WHMCS
  'links',        // Short links
  'crm',          // CRM: deals, pipelines, customers, tasks, notes (lib/crm)
  'commerce',     // Products, orders, payments, delivery (CRM commerce)
  'orders',       // CRM: COD order confirmation, payment receipts
  'ads',          // CRM: ads attribution, tracked WhatsApp links, ROI
  'connectors',   // CRM connectors: stores, carriers, accounting, CRM/ERP
  'growth',       // CRM growth: quotes, loyalty, referrals, reviews, auto campaigns, cart recovery
  'support',      // CRM support desk: tickets, surveys, knowledge base, contracts, files, warranties
  'send_quality', // Number health, warm-up, send rules, messaging cost, template assistant
  'appointments', // CRM scheduling: calendar, services, staff, queue, events
  'reports',      // CRM reports: sales reports, dashboards, goals & commissions, report settings
  'channels',     // CRM channels: Instagram/Messenger/Telegram/SMS/email inbox setup, WhatsApp groups & Channels, Google reviews
  'email_marketing', // CRM email marketing: campaigns, audiences, suppression list
  'lead_capture', // Website lead forms, WhatsApp button, chat widget, WhatsApp Flows
  'ai_agent',     // CRM AI: sales agent, review queue, AI settings, tone, coaching (lib/ai-crm)
  'governance',   // Audit trail, consent log and data requests (lib/governance); security settings stay owner/admin-only
  'crm_automation', // CRM automation: rules, lead assignment, routing, no-reply alerts, sequences, shifts
  'insights',     // CRM insights: churn, forecast, RFM segments, CLV, photo product match
  'b2b',          // CRM B2B: companies, custom objects, branches & regions
  'delivery',     // Own delivery: couriers, routes, proof of delivery, COD cash reconciliation
  'portal',       // Customer portal settings, Chrome extension devices
  'journeys',     // CRM journeys: journey builder, sandbox / test mode, landing pages & link-in-bio
  'apps',         // Apps marketplace installs + the "WABEK saved you" report (crm/platform-growth)
  'field_team',   // Field team: kiosk tablets, warranty labels, business cards, map & visits, challenges
  'voice_video',  // CRM voice & video: AI phone bot, call logs, personalised AI videos
  'migration',    // CRM migration: "we migrate you" projects with the WABEK team (#130)
  'message_logs', // Message logs: API / system sends, delivery status and failure reasons (read-only)
] as const
export type PermGroup = (typeof PERM_GROUPS)[number]

export type PermissionMap = Record<PermGroup, PermLevel>

export const PERM_PRESETS = ['admin', 'developer', 'marketing', 'support', 'viewer', 'custom'] as const
export type PermPreset = (typeof PERM_PRESETS)[number]

const all = (l: PermLevel): PermissionMap =>
  Object.fromEntries(PERM_GROUPS.map(g => [g, l])) as PermissionMap

export const PRESET_MAPS: Record<Exclude<PermPreset, 'custom'>, PermissionMap> = {
  admin: all('edit'),
  developer: { ...all('none'), integrations: 'edit', numbers: 'edit', links: 'edit', analytics: 'view', automation: 'view', connectors: 'edit' },
  marketing: { ...all('none'), campaigns: 'edit', contacts: 'edit', links: 'edit', automation: 'edit', analytics: 'view', inbox: 'view', numbers: 'view' },
  support: { ...all('none'), inbox: 'edit', contacts: 'edit', numbers: 'view', commerce: 'edit', appointments: 'edit' },
  viewer: { ...all('view'), integrations: 'none' },
}
// CRM (appended): sales work sits with support agents; marketing can follow the pipeline.
PRESET_MAPS.marketing.crm = 'view'
PRESET_MAPS.support.crm = 'edit'
// CRM growth: marketing members run loyalty / campaigns; support can send quotes.
PRESET_MAPS.marketing.growth = 'edit'
PRESET_MAPS.support.growth = 'view'

/** Stored team role for a preset: admin keeps full rights; read-only presets map to viewer. */
export function roleForPreset(preset: PermPreset, map: PermissionMap): MemberRoleName {
  if (preset === 'admin') return 'admin'
  return Object.values(map).some(l => l === 'edit') ? 'agent' : 'viewer'
}

/** Members created before per-section permissions existed. */
function legacyMap(role: MemberRoleName): PermissionMap {
  if (role === 'admin') return all('edit')
  // Sensitive sections added later stay closed for legacy members until the owner grants them.
  if (role === 'agent') return { ...all('view'), inbox: 'edit', contacts: 'edit', integrations: 'none', governance: 'none' }
  return PRESET_MAPS.viewer
}

const LEVELS: ReadonlySet<string> = new Set(['none', 'view', 'edit'])

/** Sanitise a stored/posted `{ preset, areas }` value. Returns null when unusable. */
export function parseStoredPermissions(raw: unknown): { preset: PermPreset; areas: PermissionMap } | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { preset?: unknown; areas?: unknown }
  if (!r.areas || typeof r.areas !== 'object') return null // e.g. only { instances } from an invite
  const preset = (PERM_PRESETS as readonly string[]).includes(String(r.preset)) ? (r.preset as PermPreset) : 'custom'
  const src = (r.areas && typeof r.areas === 'object' ? r.areas : {}) as Record<string, unknown>
  const areas = all('none')
  for (const g of PERM_GROUPS) if (LEVELS.has(String(src[g]))) areas[g] = src[g] as PermLevel
  return { preset, areas }
}

/** Effective section levels for a team member. */
export function effectivePermissions(role: MemberRoleName, stored: unknown): PermissionMap {
  if (role === 'admin') return all('edit')
  return storedLevels(stored) || legacyMap(role)
}

/** Sections with money, keys, exports or private data: closed until the owner opens them. */
const SENSITIVE: ReadonlySet<PermGroup> = new Set<PermGroup>(['commerce', 'orders', 'delivery', 'reports', 'integrations', 'connectors', 'governance'])

/** The stored levels; a section that came after the member was saved follows today's template. */
function storedLevels(stored: unknown): PermissionMap | null {
  const p = parseStoredPermissions(stored)
  if (!p || p.preset === 'custom') return p?.areas || null
  const saved = (stored as { areas: Record<string, unknown> }).areas
  for (const g of PERM_GROUPS) if (!(g in saved) && !SENSITIVE.has(g)) p.areas[g] = PRESET_MAPS[p.preset][g]
  return p.areas
}

/**
 * An agency in a client's workspace. "Day-to-day work" promises chats, contacts,
 * deals, tasks and tickets, so sales and support can be edited too.
 */
export function agencyPermissions(role: MemberRoleName, stored: unknown): PermissionMap {
  const map = effectivePermissions(role, stored)
  return role === 'agent' && !parseStoredPermissions(stored) ? { ...map, crm: 'edit', support: 'edit' } : map
}

export function presetOf(role: MemberRoleName, stored: unknown): PermPreset {
  if (role === 'admin') return 'admin'
  const p = parseStoredPermissions(stored)
  if (p) return p.preset !== 'custom' && PERM_GROUPS.every(g => storedLevels(stored)![g] === PRESET_MAPS[p.preset as Exclude<PermPreset, 'custom'>][g]) ? p.preset : 'custom'
  return role === 'viewer' ? 'viewer' : 'support'
}

export const levelAllows = (have: PermLevel | undefined, need: 'view' | 'edit') =>
  need === 'view' ? have === 'view' || have === 'edit' : have === 'edit'

/**
 * Dashboard side: whether the signed-in person (the /api/auth/me user) may
 * `need` in `group`. Owners and team admins always may; members without stored
 * levels get their role's legacy levels.
 */
export function userCan(
  u: { sub_account_of?: string | null; member_role?: string | null; member_permissions?: Partial<Record<string, PermLevel>> | null } | null | undefined,
  group: PermGroup,
  need: 'view' | 'edit',
): boolean {
  if (!u || !u.sub_account_of) return true
  const role: MemberRoleName = u.member_role === 'admin' || u.member_role === 'agent' ? u.member_role : 'viewer'
  if (role === 'admin') return true
  const perms = (u.member_permissions as PermissionMap | null | undefined) || effectivePermissions(role, null)
  return levelAllows(perms[group], need)
}

// ── Dashboard pages ──────────────────────────────────────────────────────────
// Which group a dashboard route belongs to. Routes not listed are personal or
// always visible (overview, profile, notifications, support, docs).
export const HREF_GROUPS: Record<string, PermGroup> = {
  '/dashboard/chat': 'inbox',
  '/dashboard/quick-replies': 'inbox',
  '/dashboard/contacts': 'contacts',
  '/dashboard/segments': 'contacts',
  '/dashboard/campaigns': 'campaigns',
  '/dashboard/otp': 'campaigns',
  '/dashboard/chatbot': 'automation',
  '/dashboard/automation': 'automation',
  '/dashboard/ai': 'automation',
  '/dashboard/analytics': 'analytics',
  '/dashboard/instances': 'numbers',
  '/dashboard/integrations': 'integrations',
  '/dashboard/api-keys': 'integrations',
  '/dashboard/wix': 'integrations',
  '/dashboard/whmcs': 'integrations',
  '/dashboard/links': 'links',
  '/dashboard/crm': 'crm',
  '/dashboard/commerce': 'commerce',
  '/dashboard/crm/connectors': 'connectors',
  '/dashboard/crm/import': 'contacts',
  '/dashboard/crm/cod': 'orders',
  '/dashboard/crm/receipts': 'orders',
  '/dashboard/crm/ads': 'ads',
  '/dashboard/crm/wa-links': 'ads',
  '/dashboard/quotes': 'growth',
  '/dashboard/loyalty': 'growth',
  '/dashboard/referrals': 'growth',
  '/dashboard/reviews': 'growth',
  '/dashboard/auto-campaigns': 'growth',
  '/dashboard/cart-recovery': 'growth',
  '/dashboard/growth-settings': 'growth',
  '/dashboard/number-health': 'send_quality',
  '/dashboard/send-rules': 'send_quality',
  '/dashboard/messaging-costs': 'send_quality',
  '/dashboard/template-assistant': 'send_quality',
  '/dashboard/appointments': 'appointments',
  '/dashboard/queue': 'appointments',
  '/dashboard/events': 'appointments',
}

/**
 * Owner-only pages (never shown to team members). /dashboard/team is not one of them:
 * members open it read-only, with their own performance and AI reviews.
 */
export const OWNER_ONLY_HREFS = [
  '/dashboard/billing', '/dashboard/sub-accounts', '/dashboard/white-label', '/dashboard/reseller',
]

const under = (path: string, href: string) => path === href || path.startsWith(href + '/')

export function groupForPath(path: string): PermGroup | null {
  let best: { g: PermGroup; len: number } | null = null
  for (const [href, g] of Object.entries(HREF_GROUPS)) if (under(path, href) && (!best || href.length > best.len)) best = { g, len: href.length }
  return best?.g || null
}

/** Pages for the owner and team admins only. */
const ADMIN_HREFS = ['/dashboard/security', '/dashboard/backups', '/dashboard/record-access']

/**
 * Whether a team member may open a dashboard route. `perms` null = account owner.
 */
export function canOpenPath(path: string, perms: PermissionMap | null | undefined, role?: string | null): boolean {
  if (!perms) return true
  if (OWNER_ONLY_HREFS.some(h => under(path, h))) return false
  if (role !== 'admin' && ADMIN_HREFS.some(h => under(path, h))) return false
  const g = groupForPath(path)
  return !g || perms[g] !== 'none'
}

// CRM quick wins: the new sections in the existing templates (marketing runs
// ads and links; support confirms orders and reviews receipts).
PRESET_MAPS.marketing.ads = 'edit'
PRESET_MAPS.support.orders = 'edit'
// ── CRM support desk (tickets, CSAT, knowledge base, contracts, files, warranties) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/tickets': 'support',
  '/dashboard/csat': 'support',
  '/dashboard/knowledge-base': 'support',
  '/dashboard/contracts': 'support',
  '/dashboard/warranties': 'support',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.support.support = 'edit'
// ── CRM reports (sales reports, dashboards, goals & commissions) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/reports': 'reports',
} satisfies Record<string, PermGroup>)
// Marketing follows the numbers; support agents see the team reports.
PRESET_MAPS.marketing.reports = 'view'
PRESET_MAPS.support.reports = 'view'
// ── CRM channels wave (crm/channels) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/channels': 'channels',
  '/dashboard/wa-groups': 'channels',
  '/dashboard/google-reviews': 'channels',
  '/dashboard/email-marketing': 'email_marketing',
  '/dashboard/zapier': 'integrations',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.support.channels = 'edit'
PRESET_MAPS.marketing.channels = 'view'
PRESET_MAPS.marketing.email_marketing = 'edit'
// ── Lead capture: website forms, WhatsApp button, chat widget, WhatsApp Flows (crm/onboarding) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/lead-capture': 'lead_capture',
  '/dashboard/wa-flows': 'lead_capture',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.marketing.lead_capture = 'edit'
PRESET_MAPS.developer.lead_capture = 'edit'
// ── CRM AI (sales agent, review queue, insights settings, tone, coaching) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/ai-agent': 'ai_agent',
  '/dashboard/ai-coaching': 'ai_agent',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.support.ai_agent = 'view'
PRESET_MAPS.marketing.ai_agent = 'view'
// ── Governance (audit trail, consent log, data requests) ──
// Read-only templates do not see the audit trail; nobody but the owner and
// team admins changes security settings (enforced server-side).
PRESET_MAPS.viewer.governance = 'none'
Object.assign(HREF_GROUPS, {
  '/dashboard/audit-log': 'governance',
  '/dashboard/privacy': 'governance',
} satisfies Record<string, PermGroup>)
OWNER_ONLY_HREFS.push('/dashboard/workspaces')
// ── CRM automation (rules, lead assignment, routing, no-reply alerts, sequences, shifts) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/crm/automations': 'crm_automation',
  '/dashboard/crm/sequences': 'crm_automation',
  '/dashboard/crm/assignment': 'crm_automation',
  '/dashboard/crm/shifts': 'crm_automation',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.support.crm_automation = 'view'
PRESET_MAPS.marketing.crm_automation = 'edit'
// ── CRM insights & B2B (crm/insights-b2b) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/crm/insights': 'insights',
  '/dashboard/crm/companies': 'b2b',
  '/dashboard/crm/objects': 'b2b',
  '/dashboard/crm/branches': 'b2b',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.marketing.insights = 'view'
PRESET_MAPS.support.b2b = 'edit'
PRESET_MAPS.support.insights = 'view'
// ── Own delivery (couriers, routes, cash reconciliation) ──
Object.assign(HREF_GROUPS, { '/dashboard/delivery': 'delivery' } satisfies Record<string, PermGroup>)
PRESET_MAPS.support.delivery = 'edit'
// ── Customer portal + Chrome extension (crm/extension-portal) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/crm/portal': 'portal',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.support.portal = 'view'
// ── CRM journeys (journey builder, sandbox, landing pages & link-in-bio) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/journeys': 'journeys',
  '/dashboard/sandbox': 'journeys',
  '/dashboard/landing-pages': 'journeys',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.marketing.journeys = 'edit'
// ── Platform growth: apps marketplace (crm/platform-growth) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/marketplace': 'apps',
} satisfies Record<string, PermGroup>)
// The affiliate program pays the account owner personally.
OWNER_ONLY_HREFS.push('/dashboard/affiliate')
// ── Field team (kiosk, warranty labels, business cards, map & visits, challenges) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/field': 'field_team',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.support.field_team = 'edit'
PRESET_MAPS.marketing.field_team = 'view'
// ── CRM voice & video (AI phone bot, personalised AI videos) ──
Object.assign(HREF_GROUPS, {
  '/dashboard/voice-bot': 'voice_video',
  '/dashboard/ai-videos': 'voice_video',
} satisfies Record<string, PermGroup>)
PRESET_MAPS.marketing.voice_video = 'edit'
PRESET_MAPS.support.voice_video = 'view'
// ── CRM migration service (#130) ──
HREF_GROUPS['/dashboard/crm/migration'] = 'migration'
// ── Message logs (Dashboard → Logs, read-only) ──
HREF_GROUPS['/dashboard/logs'] = 'message_logs'
// Developers debug API sends; marketing follows campaign delivery. Support does not need it.
PRESET_MAPS.developer.message_logs = 'view'
PRESET_MAPS.marketing.message_logs = 'view'
