// Bots and AI on the extra channels (Instagram / Messenger / Telegram / SMS /
// email) — pure routing decisions, no I/O. Unit-tested in
// tests/channels/bot-routing.test.ts. The I/O side is ./bots.ts.
//
// Each channel account chooses what runs on its inbound messages
// (channel_accounts.bot_settings, migration 330). Everything is OFF by default,
// so an account that never opens the settings keeps the wave-B behaviour
// (messages are stored, nobody answers automatically).
//
//   automation   CRM automation observer (stop sequences on reply, routing /
//                assignment, no-reply watch) + journeys "wait for reply"
//   ai_insights  CRM AI observer (voice-note transcription, conversation analysis)
//   chatbot      chatbot flows / keyword bots that apply to "all numbers"
//   ai_reply     AI auto-reply (the AI settings of `config_instance_id`)
//   ai_agent     CRM AI sales agent (the agent configured on `config_instance_id`)
//
// The AI reply and the AI agent borrow their configuration (prompt, knowledge
// base, guardrails, working hours, review mode) from one of the account's
// WhatsApp numbers (`config_instance_id`); without one they do not run.
import type { ExtraChannel } from './types'
import { fitText, textSize } from './rules'

export const CHANNEL_BOT_KEYS = ['automation', 'ai_insights', 'chatbot', 'ai_reply', 'ai_agent'] as const
export type ChannelBotKey = (typeof CHANNEL_BOT_KEYS)[number]

export interface ChannelBotSettings extends Record<ChannelBotKey, boolean> {
  /** WhatsApp number whose AI settings / AI agent configuration the channel uses. */
  config_instance_id: string | null
}

export const DEFAULT_CHANNEL_BOT_SETTINGS: ChannelBotSettings = Object.freeze({
  automation: false, ai_insights: false, chatbot: false, ai_reply: false, ai_agent: false, config_instance_id: null,
}) as ChannelBotSettings

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Stored jsonb (or a request body) → settings. Anything not exactly `true` is off. */
export function normalizeBotSettings(raw: unknown): ChannelBotSettings {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const out = { ...DEFAULT_CHANNEL_BOT_SETTINGS }
  for (const k of CHANNEL_BOT_KEYS) out[k] = r[k] === true
  out.config_instance_id = typeof r.config_instance_id === 'string' && UUID_RE.test(r.config_instance_id) ? r.config_instance_id.toLowerCase() : null
  return out
}

export const anyReplyBot = (s: ChannelBotSettings) => s.chatbot || s.ai_reply || s.ai_agent

/**
 * How the AI step runs (lib/ai-engine.ts processAIReply `agentMode`):
 *   default  the agent answers when the number has one, else the plain AI reply (WhatsApp behaviour)
 *   only     the agent only — no plain AI reply when the agent declines
 *   skip     the plain AI reply only — the number's agent is not used
 *   off      no AI reply at all
 */
export type AiMode = 'default' | 'only' | 'skip' | 'off'

export function aiModeOf(s: Pick<ChannelBotSettings, 'ai_reply' | 'ai_agent' | 'config_instance_id'>): AiMode {
  if (!s.config_instance_id) return 'off'
  if (s.ai_reply && s.ai_agent) return 'default'
  if (s.ai_agent) return 'only'
  if (s.ai_reply) return 'skip'
  return 'off'
}

export interface RoutingInput {
  channel: ExtraChannel
  settings: ChannelBotSettings
  /** Plan flag allow_omnichannel (the engines check their own flags: allow_chatbot, allow_ai, allow_ai_agent, …). */
  omnichannel: boolean
  /** Our own message echoed back by the provider (Meta is_echo). */
  echo: boolean
  /** The message is exactly an opt-out / opt-in keyword (lib/opt-out-keywords). */
  optKeyword: 'opt_out' | 'opt_in' | null
  /** contacts.opted_out (after a keyword was applied). */
  contactOptedOut: boolean
  /** Email that must never get an automatic answer (auto-reply, bulk, no-reply sender …): see isAutomatedEmail. */
  automatedEmail: boolean
  /**
   * Meta (Instagram / Messenger): the reply would go out in the standard 24 h
   * window. Bots never use the HUMAN_AGENT tag (it is for people only). Always
   * true right after an inbound message; checked again at send time.
   */
  metaStandardWindow: boolean
}

export interface RoutingDecision {
  /** Opt-out / opt-in keyword handling (record + one confirmation); nothing else answers then. */
  optKeyword: boolean
  automation: boolean
  aiInsights: boolean
  chatbot: boolean
  ai: AiMode
  /** Why no reply bot runs (for logs), null when at least one may run. */
  skipped: null | 'echo' | 'plan' | 'off' | 'opt_keyword' | 'opted_out' | 'automated_email' | 'window'
}

const NONE = (skipped: NonNullable<RoutingDecision['skipped']>, extra: Partial<RoutingDecision> = {}): RoutingDecision =>
  ({ optKeyword: false, automation: false, aiInsights: false, chatbot: false, ai: 'off', skipped, ...extra })

/**
 * What runs for one stored inbound channel message, in pipeline order:
 * opt-out keyword → observers (automation, AI insights) → chatbot → AI.
 * SMS keywords are always handled by the SMS compliance code (not here).
 */
export function routeChannelInbound(p: RoutingInput): RoutingDecision {
  if (p.echo) return NONE('echo')
  if (!p.omnichannel) return NONE('plan')
  const s = p.settings
  const observers = { automation: s.automation, aiInsights: s.ai_insights }
  const ai = aiModeOf(s)
  const wantsReply = s.chatbot || ai !== 'off'
  // Opt-out first: on SMS always (compliance, existing behaviour); on the other
  // channels only when a reply bot runs there (otherwise nothing changes).
  if (p.optKeyword && (p.channel === 'sms' || wantsReply)) return NONE('opt_keyword', { ...observers, optKeyword: true })
  if (!wantsReply) return NONE('off', observers)
  if (p.contactOptedOut) return NONE('opted_out', observers)
  if (p.channel === 'email' && p.automatedEmail) return NONE('automated_email', observers)
  if ((p.channel === 'instagram' || p.channel === 'messenger') && !p.metaStandardWindow) return NONE('window', observers)
  return { optKeyword: false, ...observers, chatbot: s.chatbot, ai, skipped: null }
}

// ── Email ────────────────────────────────────────────────────────────────────

/**
 * An email that must not be answered automatically (RFC 3834): auto-replies,
 * bulk / list mail, bounces and no-reply senders. Inputs are header values
 * (any may be null) and the sender address.
 */
export function isAutomatedEmail(p: { sender: string; autoSubmitted?: string | null; precedence?: string | null; listId?: string | null; xAutoResponse?: string | null }): boolean {
  const auto = String(p.autoSubmitted || '').trim().toLowerCase()
  if (auto && auto !== 'no') return true
  if (/^(bulk|list|junk|auto_reply)$/i.test(String(p.precedence || '').trim())) return true
  if (String(p.listId || '').trim()) return true
  if (String(p.xAutoResponse || '').trim()) return true
  const local = String(p.sender || '').split('@')[0].toLowerCase()
  return /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)([+._-]|$)/.test(local)
}

/**
 * Plain-text quote of the message a reply answers:
 *   On 2026-12-11 10:42, Sara <sara@x.com> wrote:
 *   > line 1
 *   > line 2
 */
export function quotePlain(original: string, header: string, maxChars = 4000): string {
  const body = String(original || '').replace(/\r\n/g, '\n').trim().slice(0, maxChars)
  if (!body) return ''
  return `${header}\n${body.split('\n').map(l => (l ? `> ${l}` : '>')).join('\n')}`
}

export function quoteHeader(p: { at: string | number | Date | null | undefined; name?: string | null; email?: string | null }): string {
  const d = p.at ? new Date(p.at) : null
  const when = d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''
  const who = [String(p.name || '').replace(/[\r\n<>"]/g, '').trim(), p.email ? `<${p.email}>` : ''].filter(Boolean).join(' ')
  return `On ${when || 'an earlier date'}, ${who || 'you'} wrote:`
}

// ── Text limits ──────────────────────────────────────────────────────────────

/**
 * Splits an automated reply into parts that fit the channel's composer limit
 * (paragraph → line → sentence → word boundaries; hard cut as a last resort).
 * At most `maxParts`; the last part is cut with "…" when the text is longer.
 */
export function splitForChannel(text: string, max: number, maxParts = 3, channel: ExtraChannel = 'telegram'): string[] {
  const t = String(text || '').trim()
  if (!t) return []
  if (max <= 0) return []
  const fits = (s: string) => textSize(channel, s) <= max
  if (fits(t)) return [t]
  const parts: string[] = []
  let rest = t
  while (!fits(rest) && parts.length < maxParts - 1) {
    const window = fitText(channel, rest, max)
    let cut = -1
    for (const sep of ['\n\n', '\n', '. ', '؟ ', '? ', '! ', '، ', ', ', ' ']) {
      const i = window.lastIndexOf(sep)
      if (i >= window.length * 0.4) { cut = i + sep.length; break }
    }
    if (cut <= 0) cut = window.length
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(fits(rest) ? rest : `${fitText(channel, rest, max - textSize(channel, '…')).trimEnd()}…`)
  return parts.filter(Boolean)
}
