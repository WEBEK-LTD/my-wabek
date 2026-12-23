// WhatsApp groups & Channels (#109) — pure rules, no I/O (unit-tested in
// tests/channels/groups.test.ts). Server code lives in ./server.ts.

export const GROUP_JID_RE = /^[0-9-]{5,40}@g\.us$/
export const NEWSLETTER_JID_RE = /^[0-9]{5,40}@newsletter$/

export const isGroupJid = (v: unknown): v is string => typeof v === 'string' && GROUP_JID_RE.test(v)
export const isNewsletterJid = (v: unknown): v is string => typeof v === 'string' && NEWSLETTER_JID_RE.test(v)

/** Messages a QR number may send to groups per UTC day (sends + replies). WA_GROUPS_DAILY_CAP overrides. */
export const DEFAULT_DAILY_CAP = 200
export function dailyCap(env: string | undefined = process.env.WA_GROUPS_DAILY_CAP): number {
  const n = parseInt(String(env ?? ''), 10)
  return Number.isFinite(n) && n > 0 ? Math.min(n, 5000) : DEFAULT_DAILY_CAP
}
export const remainingToday = (cap: number, used: number) => Math.max(0, cap - Math.max(0, used))

/** Start of the current UTC day (the daily cap window). */
export function utcDayStart(now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
}

/** Pause between two groups of one send: 8–15 s, jittered so it never looks scripted. */
export const PACE_MIN_MS = 8000
export const PACE_MAX_MS = 15000
export function paceDelayMs(rand: number = Math.random()): number {
  const r = Math.min(1, Math.max(0, Number.isFinite(rand) ? rand : 0.5))
  return Math.round(PACE_MIN_MS + r * (PACE_MAX_MS - PACE_MIN_MS))
}

/** Most groups one send may target, and the text length WhatsApp accepts. */
export const MAX_GROUPS_PER_SEND = 50
export const MAX_TEXT = 4096

/** Digits of a phone JID ('9665…@s.whatsapp.net' or '9665…:12@s.whatsapp.net'); null for LIDs / anything else. */
export function phoneFromJid(jid: unknown): string | null {
  if (typeof jid !== 'string' || !jid.endsWith('@s.whatsapp.net')) return null
  const d = jid.split('@')[0].split(':')[0].replace(/\D/g, '')
  return d.length >= 7 && d.length <= 15 ? d : null
}

/** Phone of the member who wrote in a group: phone JID first, then a phone-form participant. */
export function senderPhone(p: { participant?: unknown; participantPn?: unknown }): string | null {
  return phoneFromJid(p.participantPn) || phoneFromJid(p.participant)
}

export interface Member { id: string | null; phoneJid: string | null; lid: string | null; admin: string | null }
export const memberPhone = (m: Pick<Member, 'id' | 'phoneJid'>): string | null => phoneFromJid(m.phoneJid) || phoneFromJid(m.id)

/** Contact tag for members exported from a group: "group: <subject>" (≤ 40 chars). */
export function groupTag(subject: string | null | undefined): string {
  const s = String(subject || '').replace(/[{},"\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  return `group: ${s || 'WhatsApp'}`.slice(0, 40).trim()
}

export interface ExportPlan { create: string[]; tag: string[]; skipped: number }

/**
 * Which members become new contacts, which existing contacts get the group
 * tag (only when `tagExisting`), and how many are skipped (no phone shared —
 * LID-only members —, the number itself, duplicates, existing contacts when
 * not tagging, or not in `only`).
 */
export function planExport(
  members: Pick<Member, 'id' | 'phoneJid'>[],
  existing: Set<string>,
  opts: { tagExisting: boolean; ownPhone?: string | null; only?: string[] | null },
): ExportPlan {
  const only = opts.only && opts.only.length ? new Set(opts.only.map(p => String(p).replace(/\D/g, ''))) : null
  const seen = new Set<string>()
  const out: ExportPlan = { create: [], tag: [], skipped: 0 }
  const own = String(opts.ownPhone || '').replace(/\D/g, '')
  for (const m of members) {
    const phone = memberPhone(m)
    if (!phone || seen.has(phone) || (own && phone === own) || (only && !only.has(phone))) { out.skipped++; continue }
    seen.add(phone)
    if (existing.has(phone)) {
      if (opts.tagExisting) out.tag.push(phone)
      else out.skipped++
    } else out.create.push(phone)
  }
  return out
}

/** Contact custom field recording the consent behind an export. */
export function consentRecord(o: { groupSubject: string | null; groupJid: string; by: string; at: string; note?: string | null }) {
  return {
    wa_group_consent: {
      source: 'whatsapp_group', group: o.groupSubject || o.groupJid, group_jid: o.groupJid,
      by: o.by, at: o.at, ...(o.note ? { note: String(o.note).slice(0, 300) } : {}),
    },
  }
}

/** One-line preview of a group message for the list. */
export function preview(text: string | null | undefined, type = 'text', sender?: string | null): string {
  const body = String(text || '').replace(/\s+/g, ' ').trim() || (type && type !== 'text' ? `[${type}]` : '')
  const s = sender ? `${sender}: ${body}` : body
  return s.length > 120 ? `${s.slice(0, 119)}…` : s
}

export interface GroupInbound {
  groupJid: string; messageId: string | null; senderJid: string | null; senderPhone: string | null; senderName: string | null
  type: string; text: string; mediaUrl: string | null; mimeType: string | null; filename: string | null; at: string
}

const TYPES = new Set(['text', 'image', 'video', 'audio', 'ptt', 'document', 'sticker', 'location'])

/** The Baileys `message_received` payload of a group message (wabek-baileys/messages.js), normalised. Null when not a group message or nothing to show. */
export function parseGroupInbound(d: Record<string, unknown> | null | undefined): GroupInbound | null {
  if (!d || !isGroupJid(d.from)) return null
  const ts = Number(d.timestamp)
  const at = Number.isFinite(ts) && ts > 1e9 && ts < 1e11 ? new Date(ts * 1000).toISOString() : new Date().toISOString()
  const str = (v: unknown, max = 4096) => (typeof v === 'string' && v ? v.slice(0, max) : null)
  const type = typeof d.type === 'string' && TYPES.has(d.type) ? d.type : 'text'
  const text = str(d.text) || str(d.caption) || ''
  if (!text && type === 'text') return null
  const participant = str(d.participant, 120)
  return {
    groupJid: d.from as string,
    messageId: str(d.messageId, 128),
    senderJid: str(d.participantPn, 120) || participant,
    senderPhone: senderPhone({ participant: d.participant, participantPn: d.participantPn }),
    senderName: str(d.pushName, 120),
    type,
    text,
    mediaUrl: str(d.mediaUrl, 20_000_000),
    mimeType: str(d.mimeType, 120) || str(d.mimetype, 120),
    filename: str(d.filename, 200),
    at,
  }
}

export interface ServerGroup {
  jid: string; subject: string; description: string; size: number; announce: boolean; isCommunity: boolean; isCommunityAnnounce?: boolean; isAdmin: boolean
}

/** A group from GET /instance/:id/groups, validated. Community parent groups are left out (nobody chats in them). */
export function cleanServerGroups(raw: unknown): ServerGroup[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { groups?: unknown }).groups) ? (raw as { groups: unknown[] }).groups : []
  const out: ServerGroup[] = []
  for (const g of list) {
    if (!g || typeof g !== 'object') continue
    const r = g as Record<string, unknown>
    if (!isGroupJid(r.jid) || r.isCommunity === true) continue
    out.push({
      jid: r.jid as string,
      subject: String(r.subject || '').slice(0, 200),
      description: String(r.description || '').slice(0, 2000),
      size: Math.max(0, Math.min(100000, Number(r.size) || 0)),
      announce: r.announce === true,
      isCommunity: false,
      isCommunityAnnounce: r.isCommunityAnnounce === true,
      isAdmin: r.isAdmin === true,
    })
  }
  return out
}

/** May this number post in the group? Announcement-only groups need admin rights. */
export const canPost = (g: { announce: boolean; is_admin: boolean }) => !g.announce || g.is_admin

/** "https://whatsapp.com/channel/<code>", "<code>" or "<digits>@newsletter" → lookup key. */
export function parseChannelRef(input: unknown): { jid: string } | { invite: string } | null {
  const s = String(input ?? '').trim()
  if (!s) return null
  if (NEWSLETTER_JID_RE.test(s)) return { jid: s }
  const m = s.match(/^(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]{8,64})\/?(?:[?#].*)?$/i)
  if (m) return { invite: m[1] }
  if (/^[A-Za-z0-9_-]{16,64}$/.test(s)) return { invite: s }
  return null
}

export interface ChannelMeta { jid: string; name: string | null; description: string | null; invite: string | null; subscribers: number | null; role: string | null }

/**
 * Baileys newsletterMetadata() result → the fields we keep.
 * verify: shape of the WMex `xwa2_newsletter_metadata` result (thread_metadata
 * name/description { text }, invite, subscribers_count; viewer_metadata.role)
 * — taken from Baileys 6.7 parseNewsletterCreateResponse, may change with WhatsApp.
 */
export function cleanChannelMeta(raw: unknown): ChannelMeta | null {
  const n = raw && typeof raw === 'object' ? ((raw as { newsletter?: unknown }).newsletter ?? raw) as Record<string, unknown> : null
  if (!n || !isNewsletterJid(n.id)) return null
  const thread = (n.thread_metadata && typeof n.thread_metadata === 'object' ? n.thread_metadata : {}) as Record<string, unknown>
  const viewer = (n.viewer_metadata && typeof n.viewer_metadata === 'object' ? n.viewer_metadata : {}) as Record<string, unknown>
  const text = (v: unknown) => {
    const t = v && typeof v === 'object' ? (v as { text?: unknown }).text : v
    return typeof t === 'string' && t ? t.slice(0, 2000) : null
  }
  const subs = parseInt(String(thread.subscribers_count ?? ''), 10)
  return {
    jid: n.id as string,
    name: text(thread.name),
    description: text(thread.description),
    invite: typeof thread.invite === 'string' ? thread.invite : null,
    subscribers: Number.isFinite(subs) ? subs : null,
    role: typeof viewer.role === 'string' ? viewer.role.toUpperCase() : null,
  }
}

/** Only the owner or an admin of a Channel can post to it. */
export const canPostToChannel = (role: string | null | undefined) => role === 'OWNER' || role === 'ADMIN'

export type SendInput = { text: string; media_url: string | null; media_type: string | null; media_mime_type: string | null; media_filename: string | null }
const MEDIA_TYPES = new Set(['image', 'video', 'document', 'audio'])

/** Validates a message for groups / Channels. Returns an error code or the clean input. */
export function cleanSendInput(b: Record<string, unknown>): SendInput | { error: string } {
  const text = typeof b.text === 'string' ? b.text.trim() : ''
  const media = typeof b.media_url === 'string' && b.media_url.trim() ? b.media_url.trim() : null
  if (!text && !media) return { error: 'text_required' }
  if (text.length > MAX_TEXT) return { error: 'text_too_long' }
  if (media && !/^https:\/\//i.test(media)) return { error: 'invalid_media' }
  const mediaType = media ? (typeof b.media_type === 'string' && MEDIA_TYPES.has(b.media_type) ? b.media_type : 'document') : null
  return {
    text,
    media_url: media,
    media_type: mediaType,
    media_mime_type: media && typeof b.media_mime_type === 'string' ? b.media_mime_type.slice(0, 120) : null,
    media_filename: media && typeof b.media_filename === 'string' ? b.media_filename.slice(0, 200) : null,
  }
}
