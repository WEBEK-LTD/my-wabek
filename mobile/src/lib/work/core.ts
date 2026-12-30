// Campaigns, team and notification centre: the rules, without React.
// Tests: tests/mobile-work/core.test.ts. Server side: pages/api/campaigns, pages/api/team, pages/api/notifications.
import { latinDigits } from '../digits'
import type { Tone } from '../growth/core'

// ── Notifications ───────────────────────────────────────────────────────────

export type NoticeType = 'info' | 'success' | 'warning' | 'error' | 'message' | 'campaign' | 'system'
export interface Notice {
  id: string
  type: NoticeType
  title: string | null
  body: string | null
  link: string | null
  is_read: boolean
  created_at: string
  code?: string | null
  /** Title and body in the app's language (servers since 1.3.0). */
  text?: { title: string; body: string }
}
export const NOTICE_FILTERS = ['all', 'unread', 'message', 'campaign', 'success', 'warning'] as const
export type NoticeFilter = (typeof NOTICE_FILTERS)[number]

const ID = /^[0-9a-f-]{8,64}$/i
/** Pages of the web and the screen that shows the same thing; {id} = the last part of the path, or a value of the query. */
const PAGES: [path: RegExp, screen: string, id?: { screen: string; query?: string }][] = [
  [/^\/dashboard\/chat$/, '/inbox', { screen: '/chat/{id}', query: 'conversation' }],
  [/^\/dashboard\/commerce\/orders(?:\/([^/]+))?$/, '/orders', { screen: '/orders/{id}' }],
  [/^\/dashboard\/tickets(?:\/([^/]+))?$/, '/tickets', { screen: '/tickets/{id}' }],
  [/^\/dashboard\/support(?:\/([^/]+))?$/, '/support', { screen: '/support/{id}' }],
  [/^\/dashboard\/quotes(?:\/([^/]+))?$/, '/quotes', { screen: '/quotes/{id}' }],
  [/^\/dashboard\/campaigns(?:\/([^/]+))?$/, '/campaigns', { screen: '/campaigns/{id}' }],
  [/^\/dashboard\/crm\/deals$/, '/deals', { screen: '/deals/{id}', query: 'deal' }],
  [/^\/dashboard\/crm\/contacts(?:\/([^/]+))?$/, '/contacts', { screen: '/contact/{id}' }],
  [/^\/dashboard\/contacts(?:\/([^/]+))?$/, '/contacts', { screen: '/contact/{id}' }],
  [/^\/dashboard\/crm\/tasks$/, '/tasks'],
  [/^\/dashboard\/crm\/cod$/, '/cod'],
  [/^\/dashboard\/crm$/, '/crm'],
  [/^\/dashboard\/google-reviews$/, '/reviews'],
  [/^\/dashboard\/instances$/, '/numbers'],
  [/^\/dashboard\/number-health$/, '/number-health'],
  [/^\/dashboard\/appointments$/, '/appointments'],
  [/^\/dashboard\/team-chat$/, '/team-chat', { screen: '/team-chat/{id}', query: 'channel' }],
  [/^\/dashboard\/team$/, '/team'],
  [/^\/dashboard\/field\/challenges$/, '/challenges'],
  [/^\/dashboard\/reports$/, '/reports'],
  [/^\/dashboard\/reports\/goals$/, '/reports/goals'],
  [/^\/dashboard\/journeys$/, '/journeys'],
  [/^\/dashboard\/analytics$/, '/analytics'],
  [/^\/dashboard\/billing$/, '/plans'],
  [/^\/dashboard\/security$/, '/security/sessions'],
  [/^\/admin\/support$/, '/admin'],
]

/** Where a notification leads: a screen of the app, a page only the web has, or nowhere. */
export function noticeTarget(n: Pick<Notice, 'link' | 'code'>): { screen: string } | { web: string } | null {
  const link = (n.link || '').trim()
  if (n.code === 'login_verified') return { screen: '/security/sessions' }
  if (!link) return null
  if (/^https:\/\//i.test(link)) return { web: link }
  if (!link.startsWith('/') || link.startsWith('//')) return null
  const [path, search = ''] = link.split('#')[0].split('?')
  const query = (k: string) => {
    const v = new RegExp(`(?:^|&)${k}=([^&]*)`).exec(search)?.[1] || ''
    return ID.test(v) ? v : ''
  }
  if (path === '/dashboard/delivery' && n.code === 'delivery_assigned' && query('job')) return { screen: `/courier/${query('job')}` }
  if (path === '/dashboard/ai-agent') return /(?:^|&)tab=review(?:&|$)/.test(search) ? { screen: '/ai-review' } : { web: link }
  if (path === '/dashboard/chat' && !query('conversation') && query('contact')) return { screen: `/chat/latest?contact=${query('contact')}` }
  for (const [re, screen, one] of PAGES) {
    const m = re.exec(path)
    if (!m) continue
    const id = one ? (one.query ? query(one.query) : ID.test(m[1] || '') ? m[1] : '') : ''
    // A page below this one that has no number of its own (…/deals/import): the web has it.
    if (m[1] && !id) return { web: link }
    return { screen: id && one ? one.screen.replace('{id}', id) : screen }
  }
  return { web: link }
}

/** Rows and the day above the first row of each day. */
export function byDay<R extends { created_at: string }>(rows: R[]): ({ day: string } | { row: R })[] {
  const out: ({ day: string } | { row: R })[] = []
  let last = ''
  for (const row of rows) {
    const d = new Date(row.created_at)
    const day = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
    if (day !== last) out.push({ day: row.created_at })
    last = day
    out.push({ row })
  }
  return out
}

/** 0 = today, 1 = yesterday … in the phone's own days. */
export function daysAgo(iso: string, now = new Date()): number {
  const at = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  return Math.round((at(now) - at(new Date(iso))) / 86400000)
}

// ── Team ────────────────────────────────────────────────────────────────────

export type Level = 'none' | 'view' | 'edit'
export const LEVELS: Level[] = ['none', 'view', 'edit']
export type Areas = Record<string, Level>
export interface Preset { key: string; label: string; desc: string; areas: Areas | null }
export interface Catalog { presets: Preset[]; groups: { key: string; label: string }[] }
export interface Access { preset: string; areas: Areas }
export interface Member {
  id: string
  user_id: string | null
  name: string | null
  email: string | null
  role: string
  status: 'active' | 'pending' | 'suspended'
  invite_expired?: boolean
  preset: string
  permissions: Areas
  allowed_instances: string[]
  numbers_limited: boolean
  api_keys?: number
  created_at: string
}
export interface TeamAnswer {
  members: Member[]
  instances: { id: string; phone_number: string | null; display_name: string | null; connected: boolean }[]
  seats: { limit: number; used: number }
  owner: { id: string; name: string; email: string } | null
  catalog?: Catalog
}
/** Replies of one person (pages/api/team/performance.ts). */
export interface Figures { conversations_handled: number; messages_sent: number; response_rate: number | null; avg_response_minutes: number | null; last_active: string | null }

/** The template with exactly these levels, or 'custom'. */
export function presetFor(areas: Areas, c: Catalog): string {
  return c.presets.find(p => p.areas && c.groups.every(g => p.areas![g.key] === (areas[g.key] || 'none')))?.key || 'custom'
}
export const withPreset = (key: string, now: Access, c: Catalog): Access => {
  const p = c.presets.find(x => x.key === key)
  return p?.areas ? { preset: key, areas: { ...p.areas } } : { preset: 'custom', areas: now.areas }
}
export const withLevel = (group: string, level: Level, now: Access, c: Catalog): Access => {
  const areas = { ...now.areas, [group]: level }
  return { preset: presetFor(areas, c), areas }
}
/** What the member can open: the sections they may change, then the ones they may only see. */
export function accessCount(areas: Areas, c: Catalog): { edit: number; view: number } {
  const n = (l: Level) => c.groups.filter(g => areas[g.key] === l).length
  return { edit: n('edit'), view: n('view') }
}
export const MEMBER_TONE: Record<string, Tone> = { active: 'success', pending: 'warning', expired: 'danger', suspended: 'neutral' }
export const memberState = (m: Pick<Member, 'status' | 'invite_expired'>) => (m.status === 'pending' && m.invite_expired ? 'expired' : m.status)
/** Same limits as the web (locales/dashboard/team.ts legend). */
export const rateTone = (pct: number | null): Tone => (pct === null ? 'neutral' : pct >= 80 ? 'success' : pct >= 50 ? 'warning' : 'danger')
export const timeTone = (min: number | null): Tone => (min === null ? 'neutral' : min <= 5 ? 'success' : min <= 30 ? 'warning' : 'danger')

// ── Campaigns ───────────────────────────────────────────────────────────────

export interface Campaign {
  id: string
  name: string
  message: string | null
  status: string
  instance_id: string | null
  former_number?: { display_name: string | null; phone_number: string | null } | null
  media_url?: string | null
  contact_filter?: { all?: boolean; tags?: string[]; segment_id?: string; conditions?: unknown[]; [k: string]: unknown } | null
  template_name?: string | null
  template_language?: string | null
  template_variables?: string[] | null
  scheduled_at?: string | null
  started_at?: string | null
  completed_at?: string | null
  created_at: string
  delay_seconds?: number | null
  total_contacts?: number | null
  sent_count?: number | null
  delivered_count?: number | null
  read_count?: number | null
  failed_count?: number | null
  meta?: Record<string, unknown> | null
}
export type CampaignState = 'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'queued'
export const CAMPAIGN_TONE: Record<string, Tone> = {
  draft: 'neutral', scheduled: 'warning', running: 'brand', paused: 'warning', completed: 'success', failed: 'danger', cancelled: 'neutral', queued: 'warning',
}
export const CAMPAIGN_FILTERS = ['all', 'active', 'scheduled', 'draft', 'done'] as const
export type CampaignFilter = (typeof CAMPAIGN_FILTERS)[number]

/** The same status words as the web (components/campaigns/shared.ts). */
export function campaignState(c: Pick<Campaign, 'status' | 'meta'>): CampaignState {
  if (c.status === 'failed' && c.meta?.cancelled) return 'cancelled'
  if (c.status === 'scheduled' && c.meta?.queued_reason) return 'queued'
  return c.status as CampaignState
}
/** Sending now, between two batches, or waiting for another campaign of its number. */
export function isActive(c: Pick<Campaign, 'status' | 'meta' | 'scheduled_at'>, now = Date.now()): boolean {
  return c.status === 'running' || (c.status === 'scheduled' && (!!c.meta?.queued_reason || (!!c.scheduled_at && Date.parse(c.scheduled_at) <= now)))
}
export function inFilter(c: Campaign, f: CampaignFilter, now = Date.now()): boolean {
  switch (f) {
    case 'active': return isActive(c, now) || c.status === 'paused'
    case 'scheduled': return c.status === 'scheduled' && !isActive(c, now)
    case 'draft': return c.status === 'draft'
    case 'done': return c.status === 'completed' || c.status === 'failed'
    default: return true
  }
}

const HOLDS = ['instance_disconnected', 'sender_refused', 'late_start', 'error', 'audience_required', 'open_placeholders', 'plan_limit', 'budget_cap', 'account_suspended'] as const
export type Trouble = `hold_${(typeof HOLDS)[number]}` | 'number_removed' | 'wait_number' | 'wait_retry' | 'queued'
/** Put off by the server until `scheduled_at`: the day's warm-up limit, an A/B test, quiet hours (texts wk_st_<this>). */
export function postponed(c: Pick<Campaign, 'status' | 'meta' | 'scheduled_at'>): 'warmup_cap' | 'ab_wait' | 'deferred' | null {
  return c.status === 'scheduled' && c.scheduled_at ? (['warmup_cap', 'ab_wait', 'deferred'] as const).find(r => r === c.meta?.paused_reason) || null : null
}
/** Why a campaign that should be sending is not (the texts are wk_t_<this>). */
export function campaignTrouble(c: Pick<Campaign, 'status' | 'meta' | 'scheduled_at' | 'instance_id'>, now = Date.now()): Trouble | null {
  const meta = c.meta || {}
  if (['draft', 'scheduled', 'paused'].includes(c.status) && !c.instance_id) return 'number_removed'
  if (c.status === 'paused') {
    const r = HOLDS.find(x => x === meta.paused_reason)
    return r ? `hold_${r}` : null
  }
  if (!isActive(c, now)) return null
  if (meta.down_since) return !meta.down_reason || ['disconnected', 'wa_web_unreachable', 'token_expired'].includes(String(meta.down_reason)) ? 'wait_number' : 'wait_retry'
  return c.status === 'scheduled' && meta.queued_reason ? 'queued' : null
}

const n = (v: number | null | undefined) => Number(v) || 0
/** Figures of a campaign: a read message was also delivered. */
export function campaignFigures(c: Campaign) {
  const sent = n(c.sent_count), failed = n(c.failed_count), read = n(c.read_count)
  const delivered = Math.max(n(c.delivered_count), read)
  const total = Math.max(n(c.total_contacts), sent + failed)
  const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0)
  return { sent, failed, read, delivered, total, processed: sent + failed, progress: pct(sent + failed, total), deliveredPct: pct(delivered, sent), readPct: pct(read, sent) }
}
export function campaignActions(c: Campaign, now = Date.now()) {
  const active = isActive(c, now)
  return {
    start: ['draft', 'scheduled', 'paused'].includes(c.status) && !active && !!c.instance_id && c.meta?.paused_reason !== 'audience_required',
    pause: active,
    stop: ['draft', 'scheduled', 'running', 'paused'].includes(c.status) && c.status !== 'draft',
    remove: c.status !== 'running',
  }
}

/** What the server says about a start → a text key (wk_st_<key>), its values, and whether it went well. */
export function startResult(d: Record<string, unknown> | null | undefined): { key: string; ok: boolean; vars: { offset: number; total: number; sent: number; failed: number }; at: string | null } {
  const x = d || {}
  const vars = { offset: Number(x.offset) || 0, total: Number(x.total) || 0, sent: Number(x.sent) || 0, failed: Number(x.failed) || 0 }
  const at = typeof x.resume_at === 'string' ? x.resume_at : null
  const say = (key: string, ok = true) => ({ key, ok, vars, at })
  if (x.code === 'plan_limit') return say('plan_limit', false)
  if (x.queued) return say('queued')
  if (x.code === 'waiting') return say('waiting', false)
  if (['warmup_cap', 'budget_cap', 'ab_wait', 'deferred'].includes(String(x.code))) return say(String(x.code), x.code !== 'budget_cap')
  if (x.message === 'No contacts found') return say('nobody')
  if (x.done) return say(vars.failed ? 'done_failed' : 'done')
  return say('started')
}

// ── A new campaign ──────────────────────────────────────────────────────────

export interface CampaignTemplate {
  name: string; language: string; status: string; body: string
  parameterFormat: 'NAMED' | 'POSITIONAL'; paramNames: string[]; variableCount: number
  headerFormat?: string | null; headerText?: string; headerVariableCount?: number
  urlButtons?: { index: number; text: string; url: string }[]
  /** A campaign cannot fill in its header or buttons. */
  unsupported?: boolean
}
export interface Draft {
  name: string
  instanceId: string
  audience: 'all' | 'segment' | 'tags'
  segmentId: string
  tags: string
  mode: 'template' | 'text'
  template: CampaignTemplate | null
  values: string[]
  headerValue: string
  buttons: string[]
  /** Link of the header's file (template), or of the picture sent with the text (QR number). */
  media: string
  text: string
  when: 'now' | 'later'
  date: string
  time: string
  delay: string
}
export const MAX_TAGS = 50
export const isQr = (i: { instance_type?: string | null; type?: string | null } | null | undefined) => (i?.instance_type || i?.type) === 'wa_web'
export const splitTags = (text: string) => Array.from(new Set(text.split(/[,\u060C\n]/).map(s => s.trim().slice(0, 100).trim()).filter(Boolean)))
export const mediaHeader = (t: CampaignTemplate | null) => (['image', 'video', 'document'] as const).find(k => k === t?.headerFormat?.toLowerCase()) || null
const varNames = (t: CampaignTemplate) => (t.parameterFormat === 'NAMED' ? t.paramNames : Array.from({ length: t.variableCount }, (_, i) => String(i + 1)))
export const templateVars = varNames

/** A template just chosen: its first value is the customer's name. */
export const startValues = (t: CampaignTemplate) => ({
  template: t, values: varNames(t).map((_, i) => (i === 0 ? '{name}' : '')), headerValue: '', buttons: (t.urlButtons || []).map(() => ''), media: '',
})
/** The approved text with the values; one without a value stays open. */
export function filled(t: CampaignTemplate, values: string[]): string {
  const names = varNames(t)
  return t.body.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => values[names.indexOf(k)]?.trim() || m)
}
/** Can this template carry a free text to customers outside the 24 hours? (lib/campaign-text.ts freeTextParams) */
export function carriesText(body: string): boolean {
  const names = Array.from(body.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g), m => m[1])
  return names.includes('offer_details') && names.every(k => k === 'offer_details' || k === 'customer_name')
}
/** {{placeholders}} nobody fills in: not the name or phone, and no value of the contacts. */
export function openBlanks(texts: string[], known: string[]): string[] {
  const has = new Set(['name', 'phone', ...known.map(k => k.toLowerCase())])
  const found = texts.flatMap(t => Array.from(t.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g), m => m[1]))
  return Array.from(new Set(found.filter(k => !has.has(k.toLowerCase()))))
}
export function audienceOf(d: Pick<Draft, 'audience' | 'segmentId' | 'tags'>): { all: true } | { segment_id: string } | { tags: string[]; tag_operator: 'any' } | null {
  if (d.audience === 'all') return { all: true }
  if (d.audience === 'segment') return d.segmentId ? { segment_id: d.segmentId } : null
  const tags = splitTags(d.tags)
  return tags.length ? { tags, tag_operator: 'any' } : null
}

const https = (v: string) => /^https:\/\/\S+$/i.test(v.trim())
/** The first thing a step still needs (text key wk_n_<this>), or null. */
export function missing(step: 1 | 2 | 3, d: Draft, qr: boolean, scheduledIso: string | null): string | null {
  if (step === 1) {
    if (!d.name.trim()) return 'name'
    if (!d.instanceId) return 'number'
    if (d.audience === 'tags' && splitTags(d.tags).length > MAX_TAGS) return 'many_tags'
    if (!audienceOf(d)) return d.audience === 'tags' ? 'tags' : 'segment'
    return null
  }
  if (step === 2) {
    if (qr || d.mode === 'text') return !d.text.trim() ? 'text' : qr && d.media && !https(d.media) ? 'link' : null
    if (!d.template) return 'template'
    if (d.values.some(v => !v.trim()) || (d.template.headerVariableCount && !d.headerValue.trim()) || d.buttons.some(v => !v.trim())) return 'values'
    return mediaHeader(d.template) && !https(d.media) ? 'file' : null
  }
  const delay = Number(latinDigits(d.delay))
  if (!Number.isInteger(delay) || delay < 1 || delay > 60) return 'delay'
  return d.when === 'later' && !scheduledIso ? 'time' : null
}

/** The body of POST /api/campaigns. */
export function campaignBody(d: Draft, qr: boolean, scheduledIso: string | null): Record<string, unknown> {
  const t = !qr && d.mode === 'template' ? d.template : null
  const media = t ? (mediaHeader(t) ? d.media.trim() : '') : qr ? d.media.trim() : ''
  return {
    name: d.name.trim(), instance_id: d.instanceId, contact_filter: audienceOf(d), delay_seconds: Number(latinDigits(d.delay)),
    message: t ? filled(t, d.values).trim() || t.name : d.text.trim(),
    ...(t ? {
      template_name: t.name, template_language: t.language, template_variables: d.values.map(v => v.trim()),
      ...(t.parameterFormat === 'NAMED' && t.paramNames.length ? { template_param_names: t.paramNames } : {}),
      ...(mediaHeader(t) ? { template_header_format: mediaHeader(t)!.toUpperCase() } : t.headerVariableCount ? { template_header_format: 'TEXT', template_header_params: [d.headerValue.trim()] } : {}),
      ...(t.urlButtons?.length ? { template_button_params: t.urlButtons.map((b, i) => ({ index: b.index, text: d.buttons[i].trim() })) } : {}),
    } : {}),
    ...(media ? { media_url: media } : {}),
    ...(d.when === 'later' && scheduledIso ? { scheduled_at: scheduledIso } : {}),
  }
}
/** Rough minutes for so many messages. */
export const minutesFor = (recipients: number, delay: number) => Math.max(1, Math.round((recipients * (delay + 1)) / 60))
