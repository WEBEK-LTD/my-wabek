import axios, { type AxiosRequestTransformer } from 'axios'
import { createHmac } from 'crypto'
import { safeEqual } from './security'
import { wellFormedJson } from './well-formed'
import { maskPhone } from '@/lib/governance/privacy-logic'
import { hiddenPhone, isHiddenNumber, waUserId } from '@/lib/channels/types'

// ── Graph API version: ONE place for the whole app ──────────────────────────
// Every Graph call (messages, media, templates, OAuth, catalog) uses this.
// v21.0 (Oct 2024) reached the end of Meta's ~2-year support window; keep in step with the subscribe version.
export const WA_API_VERSION = process.env.WHATSAPP_API_VERSION || 'v25.0'
export const GRAPH_BASE_URL = `https://graph.facebook.com/${WA_API_VERSION}`
// /{waba}/subscribed_apps was observed to reject older versions with #200, so
// it keeps its own (env-overridable) version instead of WA_API_VERSION.
export const WA_SUBSCRIBE_API_VERSION = process.env.WHATSAPP_SUBSCRIBE_API_VERSION || 'v25.0'
export const GRAPH_SUBSCRIBE_BASE_URL = `https://graph.facebook.com/${WA_SUBSCRIBE_API_VERSION}`
const WA_BASE_URL = GRAPH_BASE_URL

export interface SendTextMessageParams {
  phoneNumberId: string
  accessToken: string
  to: string
  text: string
  previewUrl?: boolean
}

export interface SendTemplateMessageParams {
  phoneNumberId: string
  accessToken: string
  to: string
  templateName: string
  languageCode: string
  components?: unknown[]
}

export interface SendMediaMessageParams {
  phoneNumberId: string
  accessToken: string
  to: string
  type: 'image' | 'document' | 'audio' | 'video' | 'sticker'
  mediaUrl: string
  caption?: string
  filename?: string // document only — Meta rejects this field for other types
}

export interface WAMessage {
  messaging_product: string
  contacts: Array<{ input: string; wa_id: string }>
  messages: Array<{ id: string; message_status: string }>
}

const waAxios = (accessToken: string) =>
  axios.create({
    baseURL: WA_BASE_URL,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    transformRequest: ([] as AxiosRequestTransformer[]).concat(axios.defaults.transformRequest || [], body => (typeof body === 'string' ? wellFormedJson(body) : body)),
  })

/** Who a message goes to: a phone number in `to`, a customer Meta names only by id (waUserId) in `recipient`. */
export function metaRecipient(to: string): { to: string } | { recipient: string } {
  const userId = waUserId(to)
  if (userId) return { recipient: userId }
  // The digits of another hidden id are nobody's number, or somebody else's.
  if (isHiddenNumber(to)) throw new Error('Invalid phone number')
  return { to: formatPhone(to) }
}

export async function sendTextMessage({
  phoneNumberId,
  accessToken,
  to,
  text,
  previewUrl = false,
}: SendTextMessageParams): Promise<WAMessage> {
  const client = waAxios(accessToken)
  const url = `/${phoneNumberId}/messages`
  console.log(`[whatsapp] sendTextMessage phone_number_id=${phoneNumberId} to=${maskPhone(to)}`)
  try {
    const { data } = await client.post(url, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...metaRecipient(to),
      type: 'text',
      text: { preview_url: previewUrl, body: text },
    })
    return data
  } catch (err: any) {
    console.error(`[whatsapp] sendTextMessage FAILED status=${err?.response?.status} body=`, JSON.stringify(err?.response?.data))
    throw err
  }
}

/**
 * A text value for a template variable. Meta refuses line breaks, tabs, more
 * than four spaces in a row and empty values: lines are joined with " - " (a
 * space after punctuation), an empty value becomes "-", a text over `max`
 * characters ends at a word.
 */
export function cleanTemplateText(value: unknown, max = 1024): string {
  let out = ''
  for (const raw of String(value ?? '').split(/[\r\n\u2028\u2029]+/)) {
    const line = raw.replace(/\t+/g, ' ').replace(/ {5,}/g, ' ').trim()
    if (line) out += out ? `${/[.,:;!?…،؛؟]$/.test(out) ? ' ' : ' - '}${line.replace(/^[-•*]\s+/, '')}` : line
  }
  if (out.length > max) {
    const cut = out.slice(0, max - 1)
    const space = cut.lastIndexOf(' ')
    out = `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\uD800-\uDBFF]$/, '')}…`
  }
  return out || '-'
}

// Meta's limits for one text value; a button's value is part of a link or a code and is never reworded.
const TEMPLATE_TEXT_MAX: Record<string, number> = { header: 60, body: 1024 }

/** Every text value of a template in a form Meta accepts. Media, currency, date, payload and coupon values stay as they are. */
function cleanTemplateComponents(components: unknown[]): unknown[] {
  return (components as { type?: string; parameters?: { type?: string; text?: unknown }[] }[]).map(c => {
    if (!Array.isArray(c?.parameters)) return c
    const max = TEMPLATE_TEXT_MAX[String(c.type).toLowerCase()]
    return {
      ...c,
      parameters: c.parameters.map(p => (p?.type !== 'text' ? p : { ...p, text: max ? cleanTemplateText(p.text, max) : String(p.text ?? '').replace(/[\r\n\t]+/g, '') })),
    }
  })
}

export async function sendTemplateMessage({
  phoneNumberId,
  accessToken,
  to,
  templateName,
  languageCode,
  components = [],
}: SendTemplateMessageParams): Promise<WAMessage> {
  const client = waAxios(accessToken)
  const { data } = await client.post(`/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    ...metaRecipient(to),
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode },
      components: cleanTemplateComponents(components),
    },
  })
  return data
}

export async function sendMediaMessage({
  phoneNumberId,
  accessToken,
  to,
  type,
  mediaUrl,
  caption,
  filename,
}: SendMediaMessageParams): Promise<WAMessage> {
  const client = waAxios(accessToken)
  const mediaPayload: Record<string, unknown> = { link: mediaUrl }

  // Per Meta's exact rules:
  // - caption: supported on image/video/document — NOT on audio or sticker
  // - filename: supported ONLY on document — rejected on any other type
  if (caption && (type === 'image' || type === 'video' || type === 'document')) {
    mediaPayload.caption = caption
  }
  if (filename && type === 'document') {
    mediaPayload.filename = filename
  }

  const { data } = await client.post(`/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    ...metaRecipient(to),
    type,
    [type]: mediaPayload,
  })
  return data
}

export async function markMessageAsRead(
  phoneNumberId: string,
  accessToken: string,
  messageId: string
): Promise<void> {
  const client = waAxios(accessToken)
  await client.post(`/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    status: 'read',
    message_id: messageId,
  })
}

// ── Inbound media (Cloud API) ──────────────────────────────────────────────
// Meta inbound messages only include a `media.id`, not a usable URL.
// Step 1: GET /{media-id} → returns a short-lived (a few minutes) signed URL.
// Step 2: download the bytes from that URL using the same access token.
// The caller is responsible for re-uploading the bytes to permanent
// storage before the signed URL expires.
export async function fetchInboundMedia(
  mediaId: string,
  accessToken: string
): Promise<{ buffer: Buffer; mimeType: string; sizeBytes: number } | null> {
  try {
    const client = waAxios(accessToken)
    const { data: meta } = await client.get(`/${mediaId}`)
    const url = meta?.url as string | undefined
    if (!url) return null

    const fileRes = await axios.get(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      responseType: 'arraybuffer',
      timeout: 30000,
    })
    return {
      buffer: Buffer.from(fileRes.data),
      mimeType: meta?.mime_type || fileRes.headers['content-type'] || 'application/octet-stream',
      sizeBytes: Number(meta?.file_size) || fileRes.data.byteLength,
    }
  } catch (err) {
    console.error('[whatsapp] fetchInboundMedia failed:', err instanceof Error ? err.message : err)
    return null
  }
}

export interface PhoneNumberInfo { display_phone_number?: string; verified_name?: string; status?: string }

export async function getPhoneNumberInfo(
  phoneNumberId: string,
  accessToken: string
): Promise<PhoneNumberInfo> {
  const client = waAxios(accessToken)
  const read = async (fields: string) => (await client.get(`/${phoneNumberId}?fields=${fields}`, { timeout: 8000 })).data as PhoneNumberInfo
  try {
    return await read('display_phone_number,verified_name,status')
  } catch (e) {
    // A field Meta drops in a newer Graph version fails the whole check: ask again for the long-standing ones only.
    if ((e as { response?: { data?: { error?: { code?: number } } } })?.response?.data?.error?.code !== 100) throw e
    return read('display_phone_number,verified_name')
  }
}

/** Meta's own reason for a failed Graph call, safe to show to the account owner (never includes the token). */
export function metaErrorText(err: unknown): string {
  const e = (err as { response?: { status?: number; data?: { error?: { message?: string; code?: number; error_subcode?: number } } }; message?: string }) || {}
  const m = e.response?.data?.error
  if (m?.message) return `${m.message}${m.code ? ` (code ${m.code}${m.error_subcode ? `/${m.error_subcode}` : ''})` : ''}`
  if (e.response?.status) return `Meta returned HTTP ${e.response.status}`
  return e.message ? `Could not reach Meta: ${e.message}` : 'Unknown error'
}

export async function getBusinessProfile(
  phoneNumberId: string,
  accessToken: string
): Promise<Record<string, unknown>> {
  const client = waAxios(accessToken)
  const { data } = await client.get(`/${phoneNumberId}/whatsapp_business_profile`)
  return data
}

/**
 * The templates of a WhatsApp Business Account: every page of Meta's list, up
 * to 2,000 or 15 seconds (then `complete` is false). `name` narrows it down to
 * the templates with that name.
 */
export async function getMessageTemplates(
  wabaId: string,
  accessToken: string,
  name?: string
): Promise<{ data: unknown[]; complete: boolean }> {
  const client = waAxios(accessToken)
  const all: unknown[] = []
  const end = Date.now() + 15_000
  let after: string | undefined
  for (let page = 0; page < 20 && Date.now() < end; page++) {
    const { data } = await client.get(`/${wabaId}/message_templates`, { params: { limit: 100, name, after }, timeout: 10_000 })
    all.push(...(data?.data || []))
    after = data?.paging?.next ? data.paging.cursors?.after : undefined
    if (!after) return { data: all, complete: true }
  }
  return { data: all, complete: false }
}

/** Platform keys (dashboard /admin/platform-keys, else env) — loaded lazily, server only. */
const pk = () => import('./platform-keys')

export async function verifyWebhook(
  mode: string,
  token: string,
  challenge: string
): Promise<string | null> {
  // Fail closed: with no verify token configured, never echo the challenge.
  const expected = await (await pk()).platformKey('WHATSAPP_WEBHOOK_VERIFY_TOKEN')
  if (!expected) {
    console.error('[whatsapp] WHATSAPP_WEBHOOK_VERIFY_TOKEN is not set (admin platform keys or env) — rejecting webhook verification')
    return null
  }
  if (mode === 'subscribe' && safeEqual(token, expected) && typeof challenge === 'string') {
    return challenge
  }
  return null
}

/** App secrets that may sign Meta webhooks: META_APP_SECRET (platform key) plus the comma-separated META_APP_SECRETS (env). */
export async function getMetaAppSecrets(): Promise<string[]> {
  const list = [await (await pk()).platformKey('META_APP_SECRET'), ...(process.env.META_APP_SECRETS || '').split(',')]
  return Array.from(new Set(list.map(s => s.trim()).filter(Boolean)))
}

/**
 * Verify X-Hub-Signature-256 (HMAC-SHA256 of the RAW body with the app secret).
 * Returns 'valid', 'invalid', or 'unconfigured' (no app secret in env).
 */
export async function verifyMetaSignature(rawBody: Buffer, header: unknown): Promise<'valid' | 'invalid' | 'unconfigured'> {
  const secrets = await getMetaAppSecrets()
  if (!secrets.length) return 'unconfigured'
  if (typeof header !== 'string' || !header.startsWith('sha256=')) return 'invalid'
  const received = header.slice(7).trim().toLowerCase()
  for (const secret of secrets) {
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex')
    if (safeEqual(received, expected)) return 'valid'
  }
  return 'invalid'
}

/** Shared contact cards, one per line: "Name: +20 100 …, +20 …". */
function contactCardsText(cards: any): string | undefined {
  if (!Array.isArray(cards)) return undefined
  const line = (c: any) => {
    const phones = (Array.isArray(c?.phones) ? c.phones : []).map((p: any) => p?.phone || (p?.wa_id ? `+${p.wa_id}` : '')).filter(Boolean)
    return [c?.name?.formatted_name || c?.org?.company, phones.join(', ')].filter(Boolean).join(': ')
  }
  return cards.map(line).filter(Boolean).join('\n') || undefined
}

/** What the customer wrote under a file (a document without a text can repeat its file name). */
function captionOf(m: any): string | undefined {
  const file = m?.image || m?.video || m?.document
  return file?.caption !== file?.filename ? file?.caption : undefined
}

export function parseWebhookPayload(body: unknown): {
  messages: WebhookMessage[]
  statuses: WebhookStatus[]
} {
  const messages: WebhookMessage[] = []
  const statuses: WebhookStatus[] = []

  const entry = (body as any)?.entry || []
  for (const e of entry) {
    const changes = e?.changes || []
    for (const change of changes) {
      if (change?.field !== 'messages') continue
      const value = change?.value || {}
      const phoneNumberId = value?.metadata?.phone_number_id

      for (const msg of value?.messages || []) {
        // A customer with a WhatsApp username: Meta may leave out the number (`from`, `wa_id`) but always sends its own id.
        const people: any[] = value?.contacts || []
        const person = people.find(c => (msg.from_user_id && c?.user_id === msg.from_user_id) || (msg.from && c?.wa_id === msg.from)) || people[0]
        const userId: string | undefined = msg.from_user_id || person?.user_id || undefined
        messages.push({
          phoneNumberId,
          from: msg.from || (userId ? hiddenPhone(userId) : undefined),
          waUserId: userId,
          newWaUserId: msg.system?.type === 'user_changed_user_id' && msg.system.previous_user_id && msg.system.user_id
            ? { from: String(msg.system.previous_user_id), to: String(msg.system.user_id) } : undefined,
          messageId: msg.id,
          timestamp: msg.timestamp,
          type: msg.type,
          // Button replies carry their title as the visible text, files their caption.
          text: msg.text?.body ?? msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? msg.button?.text
            ?? captionOf(msg) ?? contactCardsText(msg.contacts),
          unsupportedKind: msg.unsupported?.type,
          edit: msg.edit?.original_message_id ? { messageId: msg.edit.original_message_id, text: msg.edit.message?.text?.body ?? captionOf(msg.edit.message) } : undefined,
          image: msg.image,
          document: msg.document,
          audio: msg.audio,
          video: msg.video,
          sticker: msg.sticker,
          contactName: person?.profile?.name || (person?.profile?.username ? `@${person.profile.username}` : undefined),
          referral: msg.referral,
          buttonPayload: msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id ?? msg.button?.payload,
          // Commerce (lib/commerce/chat.ts): shared location and catalog cart.
          location: msg.location,
          order: msg.order,
          // WhatsApp Flows (lib/wa-flows/inbound.ts): the submitted flow answer.
          flowReply: msg.interactive?.type === 'nfm_reply' && msg.interactive?.nfm_reply ? { responseJson: String(msg.interactive.nfm_reply.response_json ?? ''), body: msg.interactive.nfm_reply.body, name: msg.interactive.nfm_reply.name, contextId: msg.context?.id } : undefined,
        })
      }

      for (const status of value?.statuses || []) {
        const recipient = status.recipient_id || (status.recipient_user_id ? hiddenPhone(status.recipient_user_id) : undefined)
        statuses.push({
          phoneNumberId,
          messageId: status.id,
          recipientId: recipient,
          recipient_id: recipient,
          status: status.status,
          timestamp: status.timestamp,
          errors: status.errors,
        })
      }
    }
  }

  return { messages, statuses }
}

export interface WebhookMessage {
  phoneNumberId: string
  /** The sender's number, or "<user id>@lid" when Meta does not tell it. */
  from: string
  /** Meta's id of the sender for this business; also sent along with a number. */
  waUserId?: string
  /** Type 'system': the sender has another id from now on. */
  newWaUserId?: { from: string; to: string }
  messageId: string
  timestamp: string
  type: string
  text?: string
  /** Type 'unsupported': what it is, when Meta says so. */
  unsupportedKind?: string
  /** Type 'edit': the new text of an earlier message. */
  edit?: { messageId: string; text?: string }
  image?: unknown
  document?: unknown
  audio?: unknown
  video?: unknown
  sticker?: unknown
  contactName?: string
  /** Click-to-WhatsApp ad / post the customer came from. */
  referral?: unknown
  /** Interactive reply id or template quick-reply payload. */
  buttonPayload?: string
  location?: { latitude?: number; longitude?: number; name?: string; address?: string }
  order?: { catalog_id?: string; text?: string; product_items?: { product_retailer_id?: string; quantity?: number; item_price?: number; currency?: string }[] }
  /** WhatsApp Flows: interactive.nfm_reply (response_json is the answer, contextId the flow message it answers). */
  flowReply?: { responseJson: string; body?: string; name?: string; contextId?: string }
}

export interface WebhookStatus {
  phoneNumberId: string
  messageId: string
  recipientId: string
  recipient_id?: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  timestamp: string
  errors?: Array<{
    code?: string | number
    title?: string
    message?: string
    error_data?: Record<string, unknown>
  }>
}

function formatPhone(phone: string): string {
  // Remove all non-digits
  const digits = phone.replace(/\D/g, '')
  // Remove leading zeros only (don't add any country code)
  return digits.replace(/^0+/, '') || digits
}

// ── Instance rows sent to the browser ───────────────────────────────────────
// Never include access_token, session data or verify tokens. An allowlist (not
// a SELECT list) so that optional columns missing in older schemas never make
// the query fail.
const PUBLIC_INSTANCE_FIELDS = [
  'id', 'user_id', 'name', 'display_name', 'phone_number', 'phone_number_id', 'waba_id',
  'status', 'instance_type', 'type', 'is_default', 'qr_code', 'webhook_url',
  'last_seen_at', 'battery_level', 'is_phone_connected', 'created_at', 'updated_at',
  'offline_since', 'lost_notified_at', 'meta_status', 'meta_checked_at', 'registration_error', 'webhook_error',
] as const

export function toPublicInstance(row: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!row) return null
  const out: Record<string, unknown> = {}
  for (const k of PUBLIC_INSTANCE_FIELDS) if (k in row) out[k] = row[k]
  if ('register_pin' in row) out.has_register_pin = !!row.register_pin
  return out
}
