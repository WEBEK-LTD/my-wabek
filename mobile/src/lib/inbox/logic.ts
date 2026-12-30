// Pure rules of the mobile inbox (no React / Expo imports, so node:test can load them).
// Mirrors the web: lib/channels/rules.ts + types.ts (limits, Meta window, SMS parts),
// components/ai-crm/inbox.tsx (sentiment / intent filters) and lib/crm-automation/logic.ts (mentions).
import type { Template } from '../types'

export const CHANNELS = ['whatsapp', 'instagram', 'messenger', 'telegram', 'sms', 'email'] as const
export type Channel = (typeof CHANNELS)[number]
export const isChannel = (v: unknown): v is Channel => typeof v === 'string' && (CHANNELS as readonly string[]).includes(v)

/** Composer limits per channel — same numbers as CHANNEL_LIMITS on the server (lib/channels/types.ts). */
export const CHANNEL_LIMITS: Record<Channel, { maxText: number; attachments: boolean; window: 'meta_24h' | 'wa_24h' | 'none' }> = {
  whatsapp: { maxText: 4096, attachments: true, window: 'wa_24h' },
  instagram: { maxText: 1000, attachments: true, window: 'meta_24h' },
  messenger: { maxText: 2000, attachments: true, window: 'meta_24h' },
  telegram: { maxText: 4096, attachments: true, window: 'none' },
  sms: { maxText: 1600, attachments: false, window: 'none' },
  email: { maxText: 50000, attachments: true, window: 'none' },
}

/** Badge colours (web components/channels/ChannelBadge.tsx, light theme). */
export const CHANNEL_TINT: Record<Channel, { fg: string; bg: string }> = {
  whatsapp: { fg: '#128C4B', bg: '#E5F9EE' },
  instagram: { fg: '#C1275B', bg: '#FCEAF0' },
  messenger: { fg: '#0A66D6', bg: '#E6F1FF' },
  telegram: { fg: '#1A7FB0', bg: '#E8F5FB' },
  sms: { fg: '#B45309', bg: '#FEF3E2' },
  email: { fg: '#5B3FD6', bg: '#F1EEFF' },
}

/** Channel of an /api/inbox row. Without channel_account_id the account was removed: still no WhatsApp conversation. */
export function channelOf(c: { channel?: string | null; channel_account_id?: string | null; channel_account?: { channel?: string } | null }): Channel {
  const ch = c.channel_account?.channel || c.channel
  return isChannel(ch) ? ch : 'whatsapp'
}

const DAY = 24 * 3600 * 1000

/** Meta's reply window: 24 h standard, then 7 days with the human-agent tag, then closed. */
export function metaWindow(lastInboundAt: string | number | Date | null | undefined, now = Date.now()): { mode: 'standard' | 'human_agent' | 'closed'; msLeft: number } {
  if (!lastInboundAt) return { mode: 'closed', msLeft: 0 }
  const age = now - new Date(lastInboundAt).getTime()
  if (!Number.isFinite(age)) return { mode: 'closed', msLeft: 0 }
  if (age < DAY) return { mode: 'standard', msLeft: DAY - age }
  if (age < 7 * DAY) return { mode: 'human_agent', msLeft: 7 * DAY - age }
  return { mode: 'closed', msLeft: 0 }
}

const GSM_BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
const GSM_EXT = '^{}\\[~]|€\f'

/** SMS parts a text needs (GSM-7: 160 / 153 per part; otherwise UCS-2: 70 / 67). */
export function smsSegments(text: string): number {
  let gsm = true, units = 0
  for (const ch of text) {
    if (GSM_BASIC.includes(ch)) units += 1
    else if (GSM_EXT.includes(ch)) units += 2
    else { gsm = false; break }
  }
  if (!gsm) { units = text.length; return units === 0 ? 0 : units <= 70 ? 1 : Math.ceil(units / 67) }
  return units === 0 ? 0 : units <= 160 ? 1 : Math.ceil(units / 153)
}

/** UTF-8 bytes of a text (web: lib/channels/rules.ts). */
function utf8Bytes(text: string): number {
  let n = 0
  for (const ch of text) { const c = ch.codePointAt(0) || 0; n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4 }
  return n
}

export interface ComposerState {
  channel: Channel
  maxText: number
  length: number
  /** Characters over the limit, or left. */
  over: number
  left: number
  /** Show the "n characters left" counter (close to the limit). */
  nearLimit: boolean
  attachments: boolean
  window: { mode: 'standard' | 'human_agent' | 'closed'; msLeft: number } | null
  smsParts: number
  blocked: boolean
}

/** What the composer of a channel conversation allows right now (web: channelThreadState). */
export function composerState(channel: Channel, text: string, lastInboundAt: string | null | undefined, now = Date.now()): ComposerState {
  const lim = CHANNEL_LIMITS[channel]
  const typed = text.trim()
  const length = typed.length
  const size = channel === 'instagram' ? utf8Bytes(typed) : length
  // Characters, at what one takes on average here (Instagram counts bytes: an Arabic letter is two).
  const room = (lim.maxText - size) / (length ? size / length : 1)
  const over = room < 0 ? Math.ceil(-room) : 0
  const left = Math.max(0, Math.floor(room))
  const window = lim.window === 'meta_24h' ? metaWindow(lastInboundAt, now) : null
  return {
    channel, maxText: lim.maxText, length, over, left,
    nearLimit: left <= Math.min(200, Math.floor(lim.maxText * 0.15)),
    attachments: lim.attachments,
    window,
    smsParts: channel === 'sms' ? smsSegments(text) : 0,
    blocked: over > 0 || window?.mode === 'closed',
  }
}

/** Whole days left (at least 1) / hours / minutes for the window notes. */
export const daysLeft = (ms: number) => Math.max(1, Math.ceil(ms / DAY))
export const hoursLeft = (ms: number) => Math.floor(ms / 3600000)
export const minutesLeft = (ms: number) => Math.max(1, Math.floor(ms / 60000))

/** Email subject of a thread: the latest message whose meta carries one. */
export function threadSubject(messages: { meta?: unknown; created_at: string }[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const meta = messages[i].meta
    const s = meta && typeof meta === 'object' ? (meta as { subject?: unknown }).subject : null
    if (typeof s === 'string' && s.trim()) return s.trim()
  }
  return null
}

// ── Approved templates ───────────────────────────────────────────────────────

// Values are kept by variable name; "#" cannot be part of one.
export const TPL_HEADER = '#header'
export const tplLink = (index: number) => `#link${index}`

/** Body variables in order: "1", "2" … or their names. */
export const tplVars = (tpl: Template): string[] =>
  tpl.parameterFormat === 'NAMED' ? tpl.paramNames : Array.from({ length: tpl.variableCount }, (_, i) => String(i + 1))

/** The kind of file a template starts with. */
export const tplFile = (tpl: Template) => (['image', 'video', 'document'] as const).find(k => k === tpl.headerFormat?.toLowerCase())

/** `template` of /api/whatsapp/chat-send (web: components/inbox/TemplatesModal.tsx). */
export function templateRequest(tpl: Template, values: Record<string, string>, media: { url: string; filename: string; mime_type: string } | null) {
  const v = (key: string) => (values[key] || '').trim()
  const file = tplFile(tpl)
  return {
    name: tpl.name,
    language: tpl.language,
    params: tpl.parameterFormat === 'NAMED' ? Object.fromEntries(tplVars(tpl).map(k => [k, v(k)])) : tplVars(tpl).map(v),
    ...(tpl.headerVariableCount ? { header_params: tpl.headerParamName ? { [tpl.headerParamName]: v(TPL_HEADER) } : [v(TPL_HEADER)] } : {}),
    ...(file && media ? { header_media: { type: file, ...media } } : {}),
    ...(tpl.urlButtons?.length ? { button_params: tpl.urlButtons.map(b => ({ index: b.index, text: v(tplLink(b.index)) })) } : {}),
  }
}

/** The files of a message after the first one (media_url): meta.attachments lists them all. */
export function extraFiles(m: { media_url?: string | null; meta?: unknown }): { url: string; mime: string; filename: string | null }[] {
  const list = m.meta && typeof m.meta === 'object' ? (m.meta as { attachments?: unknown }).attachments : null
  if (!Array.isArray(list)) return []
  return list.flatMap(a => {
    const f = (a || {}) as { url?: unknown; mime?: unknown; filename?: unknown }
    if (typeof f.url !== 'string' || !/^https:/i.test(f.url) || f.url === m.media_url) return []
    return [{ url: f.url, mime: typeof f.mime === 'string' ? f.mime : '', filename: typeof f.filename === 'string' ? f.filename : null }]
  })
}

// ── CRM AI ───────────────────────────────────────────────────────────────────

export type Sentiment = 'positive' | 'neutral' | 'negative' | 'angry'
export type Intent = 'none' | 'low' | 'medium' | 'high'
export interface Insight { sentiment?: Sentiment | null; intent?: Intent | null; sentiment_score?: number | null; intent_score?: number | null }
export type AiFilter = 'unhappy' | 'hot' | 'awaiting'

export const isUnhappy = (i: Insight | null | undefined) => i?.sentiment === 'negative' || i?.sentiment === 'angry'
export const isHot = (i: Insight | null | undefined) => i?.intent === 'high'

export function matchesAiFilter(i: Insight | null | undefined, f: AiFilter | null, lastFrom?: string | null): boolean {
  if (!f) return true
  if (f === 'awaiting') return lastFrom === 'inbound'
  return f === 'unhappy' ? isUnhappy(i) : isHot(i)
}

/** Badges a row shows: sentiment only when unhappy, intent when medium or high. */
export function insightBadges(i: Insight | null | undefined): { sentiment: 'negative' | 'angry' | null; intent: 'medium' | 'high' | null } {
  return {
    sentiment: i?.sentiment === 'negative' || i?.sentiment === 'angry' ? i.sentiment : null,
    intent: i?.intent === 'medium' || i?.intent === 'high' ? i.intent : null,
  }
}

/** A CRM AI feature is usable when the plan flag, the account switch and the feature's own switch are all on. */
export function aiFeatureOn(
  s: { access?: { features?: Record<string, boolean> }; settings?: Record<string, unknown> } | null | undefined,
  feature: 'summary' | 'sentiment' | 'transcription' | 'translation' | 'agent',
): boolean {
  if (!s?.access?.features?.[feature] || s.settings?.enabled !== true) return false
  const own: Record<string, string | null> = { summary: null, agent: null, sentiment: 'sentiment_enabled', transcription: 'transcription_enabled', translation: 'translation_enabled' }
  const key = own[feature]
  return key ? s.settings?.[key] === true : true
}

export const isAudio = (m: { type?: string | null }) => m.type === 'ptt' || m.type === 'audio' || m.type === 'voice'

// ── Team chat mentions ───────────────────────────────────────────────────────

const MENTION_RE = /@\[([^\]]{1,80})\]\(([0-9a-f-]{36})\)/gi

/** Token the server understands for an @mention (same as the web). */
export const mentionToken = (name: string, id: string) => `@[${name.replace(/[[\]()]/g, '').slice(0, 80)}](${id}) `

/** Splits a message body into text and mention parts for display. */
export function splitMentions(body: string): ({ text: string } | { mention: string; id: string })[] {
  const out: ({ text: string } | { mention: string; id: string })[] = []
  let last = 0
  for (const m of body.matchAll(MENTION_RE)) {
    const at = m.index ?? 0
    if (at > last) out.push({ text: body.slice(last, at) })
    out.push({ mention: m[1], id: m[2].toLowerCase() })
    last = at + m[0].length
  }
  if (last < body.length) out.push({ text: body.slice(last) })
  return out
}

export const mentionsOf = (body: string) => Array.from(new Set(splitMentions(body).flatMap(p => ('id' in p ? [p.id] : []))))

/** "@ka" being typed at the end of the composer → "ka" (to suggest people); null otherwise. */
export function mentionQuery(text: string): string | null {
  const m = text.match(/(?:^|\s)@([^\s@[\]()]{0,30})$/)
  return m ? m[1] : null
}

/** Replaces the "@query" being typed with the mention token. */
export function insertMention(text: string, name: string, id: string): string {
  return text.replace(/(^|\s)@([^\s@[\]()]{0,30})$/, (_m, sp) => `${sp}${mentionToken(name, id)}`)
}

// ── Push notifications → screen ──────────────────────────────────────────────

const ID_RE = /^[0-9a-f-]{8,64}$/i
const idIn = (data: Record<string, unknown> | undefined, key: string) => {
  const v = data?.[key]
  return typeof v === 'string' && ID_RE.test(v) ? v : ''
}

/** Path of a conversation screen: by conversation id, or the contact's latest conversation. */
export function chatHref(conversationId: string, contactId: string): string {
  if (conversationId) return contactId ? `/chat/${conversationId}?contact=${contactId}` : `/chat/${conversationId}`
  return `/chat/latest?contact=${contactId}`
}

/**
 * Screens other tracks own that may not exist in every build: until they do the
 * app opens the CRM hub (safe fallback). Keep in sync with the route names the
 * server sends (lib/mobile-push.ts ROUTE).
 */
export const FALLBACK_ROUTES: Record<string, string> = {
  reports: '/reports', journeys: '/journeys', calls: '/calls', reviews: '/reviews', google_reviews: '/reviews', shifts: '/crm',
}

/**
 * Routes for the inbox / AI / team chat kinds and the ones that had no screen.
 * Returns null when the generic table (lib/push.ts) should decide.
 */
export function inboxPushRoute(data: Record<string, unknown> | undefined): string | null {
  const kind = typeof data?.kind === 'string' ? data.kind : ''
  const route = typeof data?.route === 'string' ? data.route : ''
  const conv = idIn(data, 'conversation_id')
  const contact = idIn(data, 'contact_id')
  switch (kind) {
    case 'ai_handoff':
    case 'no_reply':
    case 'lead_assigned':
    case 'message':
      return conv || contact ? chatHref(conv, contact) : '/inbox'
    case 'ai_review_pending': return '/ai-review'
    case 'campaign_done': return '/campaigns'
    case 'team_chat': { const ch = idIn(data, 'channel_id'); return ch ? `/team-chat/${ch}` : '/team-chat' }
    case 'portal_ticket_reply': { const t = idIn(data, 'ticket_id'); return t ? `/tickets/${t}` : '/tickets' }
    case 'google_review_new':
    case 'google_review_negative': return FALLBACK_ROUTES.reviews
    case 'automation_notify': { const d = idIn(data, 'deal_id'); return d ? `/deals/${d}` : contact ? `/contact/${contact}` : '/tasks' }
    case 'crm_mention': return contact ? `/contact/${contact}` : '/tasks'
    case 'morning_brief': return '/reports/brief'
    case 'weekly_report': return '/reports/weekly'
    default: break
  }
  if (route && FALLBACK_ROUTES[route]) return FALLBACK_ROUTES[route]
  return null
}

// ── AI review queue ("ask before reply") ─────────────────────────────────────

export interface AgentAction {
  id: string
  run_id: string | null
  kind: string
  status: string
  contact_id: string | null
  instance_id?: string | null
  reply_text?: string | null
  created_at: string
}

export interface ReviewRun { runId: string; contactId: string | null; instanceId: string | null; reply: string; actions: string[]; createdAt: string; expired: boolean }

/** Pending turns of the AI agent, one per run (the reply plus the actions planned with it), oldest first. */
export function reviewRuns(actions: AgentAction[], now = Date.now()): ReviewRun[] {
  const by = new Map<string, AgentAction[]>()
  for (const a of actions) {
    if (a.status !== 'pending_review' || !a.run_id) continue
    by.set(a.run_id, [...(by.get(a.run_id) || []), a])
  }
  const out: ReviewRun[] = []
  for (const [runId, rows] of by) {
    const reply = rows.find(r => r.kind === 'reply')
    if (!reply) continue
    out.push({
      runId, contactId: reply.contact_id, instanceId: reply.instance_id || null, reply: reply.reply_text || '',
      actions: Array.from(new Set(rows.filter(r => r.kind !== 'reply').map(r => r.kind))),
      createdAt: reply.created_at,
      expired: now - new Date(reply.created_at).getTime() > DAY,
    })
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}
