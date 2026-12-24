// Message logs — failure reason mapping (pure, no imports; shared by the
// dashboard, the mobile app's copy of the keys, the API and unit tests).
//
// A failed send carries a raw code and/or message from one of:
//   - Meta's Cloud API (numeric codes, sync errors or status webhooks:
//     messages.meta.error_code / error_msg),
//   - the WhatsApp Web (Baileys) bridge (lib/wa-web errors → wa_web_* codes),
//   - WABEK's own checks (send guard, API validation: plan_limit, opted_out …).
// `failureReason()` turns that into one stable reason key; the UI shows the
// localised text for the key and keeps the raw code/message in the details.

export const FAILURE_REASONS = [
  // Recipient
  'not_on_whatsapp', 'invalid_recipient', 'outside_window', 'marketing_opt_out', 'ecosystem_limit', 'experiment',
  // Rate limits
  'spam_limit', 'pair_limit', 'rate_limit',
  // Content / templates
  'unsupported_type', 'media_error', 'template_params', 'template_missing', 'template_paused', 'template_disabled', 'template_format', 'text_too_long', 'invalid_param',
  // Number / account
  'number_not_registered', 'token_expired', 'account_locked', 'payment_issue', 'policy_block', 'permission',
  // WhatsApp Web
  'disconnected', 'wa_web_unreachable', 'not_confirmed',
  // WABEK checks
  'plan_limit', 'opted_out', 'blocked_contact', 'budget_cap', 'account_suspended', 'no_instance', 'validation', 'api_plan', 'api_permission', 'rate_limited_api', 'duplicate_request', 'too_late',
  // Generic
  'meta_unavailable', 'meta_generic', 'unknown',
] as const
export type FailureReason = (typeof FAILURE_REASONS)[number]

/**
 * Reasons that refuse every message in the same way, whoever receives it (the
 * number, the account or the template). A campaign waits and tries again
 * instead of failing the rest of its recipients one by one.
 */
export const EVERY_RECIPIENT_REASONS: ReadonlySet<FailureReason> = new Set<FailureReason>([
  'number_not_registered', 'token_expired', 'account_locked', 'payment_issue', 'policy_block', 'permission',
  'disconnected', 'wa_web_unreachable', 'spam_limit', 'rate_limit',
  'template_missing', 'template_paused', 'template_disabled',
])

// Meta Cloud API error codes → reason. Sources: Meta "Error codes" reference
// for the WhatsApp Cloud API (graph error.code / status webhook errors[].code).
const META_CODES: Record<string, FailureReason> = {
  // Authorization / permissions
  '0': 'token_expired', '190': 'token_expired', '3': 'permission', '10': 'permission',
  // Throttling
  '4': 'rate_limit', '80007': 'rate_limit', '130429': 'rate_limit', '131048': 'spam_limit', '131056': 'pair_limit',
  // Integrity / account
  '368': 'policy_block', '131031': 'account_locked', '131042': 'payment_issue', '131045': 'number_not_registered', '133010': 'number_not_registered',
  // Parameters
  '100': 'invalid_param', '131008': 'invalid_param', '131009': 'invalid_param', '33': 'invalid_param',
  // Recipient
  '131026': 'not_on_whatsapp', '1013': 'not_on_whatsapp', '131021': 'invalid_recipient', '131030': 'invalid_recipient',
  '131047': 'outside_window', '470': 'outside_window',
  '131049': 'ecosystem_limit', '131050': 'marketing_opt_out', '130472': 'experiment',
  // Content
  '131051': 'unsupported_type', '131052': 'media_error', '131053': 'media_error',
  // Templates
  '132000': 'template_params', '132012': 'template_params', '132001': 'template_missing', '132005': 'text_too_long',
  '132007': 'template_format', '132015': 'template_paused', '132016': 'template_disabled',
  // Service
  '1': 'meta_unavailable', '2': 'meta_unavailable', '131016': 'meta_unavailable', '131000': 'meta_generic', '131005': 'permission',
}

// WABEK / gateway / bridge codes (case-insensitive) → reason.
const APP_CODES: Record<string, FailureReason> = {
  plan_limit: 'plan_limit', opted_out: 'opted_out', blocked: 'blocked_contact', budget_cap: 'budget_cap', account_suspended: 'account_suspended',
  outside_window: 'outside_window', no_template: 'outside_window', no_instance: 'no_instance', no_connected_number: 'no_instance',
  instance_not_connected: 'disconnected', instance_not_configured: 'disconnected', not_cloud_api: 'unsupported_type',
  missing_to: 'validation', missing_message: 'validation', validation: 'validation', invalid_phone: 'invalid_recipient', no_phone: 'invalid_recipient', no_whatsapp_number: 'invalid_recipient', invalid_request: 'validation',
  plan_no_api: 'api_plan', api_not_in_plan: 'api_plan', permission_denied: 'api_permission', member_forbidden: 'api_permission', api_key_permission: 'api_permission',
  rate_limited: 'rate_limited_api', too_many_requests: 'rate_limited_api', idempotency_in_progress: 'duplicate_request',
  too_late: 'too_late',
  wa_web_disconnected: 'disconnected', wa_web_unreachable: 'wa_web_unreachable', wa_web_rate_limit: 'rate_limit',
  wa_web_not_on_whatsapp: 'not_on_whatsapp', wa_web_timeout: 'not_confirmed', not_confirmed: 'not_confirmed',
  wa_web_failed: 'unknown', send_failed: 'unknown',
  // Senders that only pass on the text of the check.
  'recipient is blocked': 'blocked_contact', 'no connected whatsapp number': 'no_instance',
}

// Text patterns for errors that only come with a message (WhatsApp Web, older rows).
const TEXT_RULES: Array<[RegExp, FailureReason]> = [
  // The bridge took too long: the message may have gone out.
  [/did not answer|failed \(504\)/i, 'not_confirmed'],
  [/not (registered )?on whatsapp|not a whatsapp user|isn'?t on whatsapp|no whatsapp account|undeliverable/i, 'not_on_whatsapp'],
  [/instance not (connected|found)|not connected|disconnected|connection closed|logged ?out|restore failed|qr/i, 'disconnected'],
  [/server unreachable|ECONNREFUSED|ETIMEDOUT|fetch failed/i, 'wa_web_unreachable'],
  [/rate[- ]?(over)?limit|too many|429/i, 'rate_limit'],
  [/24[- ]?hour|re-?engagement|outside[_ ]the? ?window|outside_window/i, 'outside_window'],
  [/opted[ _-]?out/i, 'opted_out'],
  [/message limit|plan limit/i, 'plan_limit'],
  [/budget/i, 'budget_cap'],
  [/access token|session has expired|OAuthException/i, 'token_expired'],
  [/template.*(does not exist|not found)/i, 'template_missing'],
  [/template.*paused/i, 'template_paused'],
  [/template.*disabled/i, 'template_disabled'],
  [/parameter|param/i, 'invalid_param'],
  [/media|download|upload/i, 'media_error'],
  [/invalid (phone|number|recipient)/i, 'invalid_recipient'],
]

/** Normalises a raw code (number, "131026", "(#131026) …", "PLAN_LIMIT"). */
export function normaliseCode(code: unknown): string | null {
  if (code === null || code === undefined || code === '') return null
  const s = String(code).trim()
  if (!s) return null
  const hash = s.match(/^\(#(\d+)\)/)
  if (hash) return hash[1]
  if (/^\d+$/.test(s)) return String(parseInt(s, 10))
  return s.toLowerCase()
}

/** Meta numeric code embedded in a message, e.g. "(#131047) Re-engagement message". */
function codeInText(text: string): string | null {
  const m = text.match(/\(#(\d{1,6})\)/) || text.match(/\bcode[ :=]+(\d{3,6})\b/i)
  return m ? m[1] : null
}

/**
 * The reason key for a failure. `code` wins over `message`; unknown codes fall
 * back to the message text, then to a generic bucket (Meta's 13xxxx codes →
 * meta_generic, anything else → unknown).
 */
export function failureReason(code: unknown, message?: unknown): FailureReason {
  const c = normaliseCode(code)
  if (c) {
    if (META_CODES[c]) return META_CODES[c]
    if (APP_CODES[c]) return APP_CODES[c]
    if (/^132\d{3}$/.test(c)) return 'template_format'
    if (/^20\d$|^2\d\d$/.test(c)) return 'permission'
  }
  const text = typeof message === 'string' ? message : ''
  if (text) {
    const inner = codeInText(text)
    if (inner && META_CODES[String(parseInt(inner, 10))]) return META_CODES[String(parseInt(inner, 10))]
    for (const [re, reason] of TEXT_RULES) if (re.test(text)) return reason
  }
  if (c && /^13\d{4}$/.test(c)) return 'meta_generic'
  return 'unknown'
}

// Trying again cannot help (or could send it twice): a person has to act.
const FINAL_REASONS: ReadonlySet<FailureReason> = new Set<FailureReason>([
  'not_on_whatsapp', 'invalid_recipient', 'outside_window', 'marketing_opt_out', 'opted_out', 'blocked_contact', 'template_params', 'template_missing',
  'template_paused', 'template_disabled', 'template_format', 'text_too_long', 'not_confirmed', 'too_late',
])

/** Whether sending the same message again later is pointless. `error` = the code or message of the failed send. */
export function isFinalFailure(error: unknown): boolean {
  return FINAL_REASONS.has(failureReason(error, error))
}

/** Raw code + message of a messages row (meta.error_code / error_msg and older spellings). */
export function errorFromMeta(meta: Record<string, unknown> | null | undefined): { code: string | null; message: string | null } {
  if (!meta || typeof meta !== 'object') return { code: null, message: null }
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = meta[k]
      if (v !== undefined && v !== null && v !== '') return typeof v === 'object' ? JSON.stringify(v) : String(v)
    }
    return null
  }
  return {
    code: pick('error_code', 'errorCode', 'code'),
    message: pick('error_msg', 'error_message', 'error', 'errorMessage', 'error_title'),
  }
}

/** Short code for a WhatsApp Web (Baileys bridge) send error, stored as error_code. */
export function waWebErrorCode(message: string | null | undefined): string {
  const m = String(message || '')
  if (/not (registered )?on whatsapp|not a whatsapp user/i.test(m)) return 'wa_web_not_on_whatsapp'
  if (/instance not (connected|found)|restore failed|not connected|connection closed|logged ?out/i.test(m)) return 'wa_web_disconnected'
  if (/did not answer|failed \(504\)/i.test(m)) return 'wa_web_timeout'
  if (/server unreachable|not configured|ECONNREFUSED|ETIMEDOUT|fetch failed|failed \(50[23]\)/i.test(m)) return 'wa_web_unreachable'
  if (/rate[- ]?(over)?limit|too many|\(429\)/i.test(m)) return 'wa_web_rate_limit'
  return 'wa_web_failed'
}

/** Meta's error code from an axios error of the Graph API, if any. */
export function metaErrorCode(err: unknown): string | null {
  const e = err as { response?: { status?: number; data?: { error?: { code?: unknown; error_subcode?: unknown } } } } | null
  const code = e?.response?.data?.error?.code
  if (code !== undefined && code !== null) return String(code)
  // An error page instead of an answer: Meta is down for a moment (2), or took too long, and then the message may have gone out.
  const status = Number(e?.response?.status) || 0
  return status === 504 ? 'not_confirmed' : status >= 500 ? '2' : null
}

// ── Email marketing and WhatsApp groups / Channels (migration 388) ───────────
// Separate reason lists: their rows come from other tables (email_mkt_*,
// wa_group_messages, wa_newsletter_posts) and their copy carries a "how to fix"
// hint (fx_<reason> in locales/dashboard/message-logs/channels.ts).

export const EMAIL_REASONS = [
  'email_hard_bounce', 'email_soft_bounce', 'email_invalid_address', 'email_no_address', 'email_suppressed',
  'email_unsubscribed', 'email_complained', 'email_opted_out', 'email_provider_rejected', 'email_domain_not_verified',
  'email_not_configured', 'email_smtp_auth', 'email_provider_unreachable', 'email_provider_rate_limit',
  'email_provider_quota', 'email_plan', 'email_account_suspended', 'email_quota', 'email_invalid_request', 'email_campaign_cancelled',
  'email_campaign_failed', 'email_unknown',
] as const
export type EmailReason = (typeof EMAIL_REASONS)[number]

export const GROUP_REASONS = [
  'group_not_admin', 'group_left', 'group_not_found', 'group_disconnected', 'group_server_unreachable',
  'group_media_too_large', 'group_media_error', 'group_rate_limited', 'group_daily_cap', 'group_channel_not_owned',
  'group_plan', 'group_account_suspended', 'group_invalid_content', 'group_unknown',
] as const
export type GroupReason = (typeof GROUP_REASONS)[number]

/**
 * Short code stored in error_code for an email send error (provider answer,
 * SMTP message, WABEK refusal). Codes WABEK already uses pass through.
 */
export function emailErrorCode(error: unknown): string {
  const s = String(error ?? '').trim()
  if (!s) return 'send_failed'
  const low = s.toLowerCase()
  if (/^[a-z][a-z0-9_]{1,40}$/.test(low)) {
    const http = low.match(/^(sendgrid|mailgun|ses)_(\d{3})$/)
    if (http) {
      const st = Number(http[2])
      if (st === 401 || st === 403) return 'provider_auth'
      if (st === 429) return 'provider_rate_limit'
      if (st >= 500) return 'provider_unavailable'
      return 'provider_rejected'
    }
    if (low === 'invalid_recipient') return 'invalid_address'
    if (low === 'provider_timeout') return 'provider_unreachable'
    if (low === 'provider' || low === 'smtp_host_not_allowed') return 'not_configured'
    return low
  }
  if (/not verified|unverified|verify (your )?(domain|sender)|sender identity|domain.*(not|isn'?t) (verified|authori[sz]ed)/i.test(s)) return 'domain_not_verified'
  if (/\b53[45]\b|auth(entication)? (failed|unsuccessful|required)|invalid login|username and password|bad credentials|EAUTH/i.test(s)) return 'smtp_auth'
  if (/daily (sending )?quota|sending quota|maximum sending rate|quota exceeded|limit exceeded/i.test(s)) return 'provider_quota'
  if (/\b55[0-4]\b|user unknown|no such user|mailbox (unavailable|not found|does not exist)|recipient (address )?rejected|does not exist/i.test(s)) return 'mailbox_unavailable'
  if (/\b4[25]\d\b|mailbox full|over quota|try again later|temporar/i.test(s)) return 'soft_bounce'
  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|EHOSTUNREACH|ESOCKET|connection (refused|timed out|closed)|greeting never received/i.test(s)) return 'provider_unreachable'
  if (/too many|rate limit|throttl/i.test(s)) return 'provider_rate_limit'
  return 'send_failed'
}

const EMAIL_CODES: Record<string, EmailReason> = {
  hard_bounce: 'email_hard_bounce', mailbox_unavailable: 'email_hard_bounce', bounced: 'email_hard_bounce',
  soft_bounce: 'email_soft_bounce', deferred: 'email_soft_bounce',
  invalid_email: 'email_invalid_address', invalid_address: 'email_invalid_address', invalid_recipient: 'email_invalid_address',
  no_email: 'email_no_address', contact_not_found: 'email_no_address', invalid_target: 'email_no_address',
  suppressed: 'email_suppressed', unsubscribed: 'email_unsubscribed', complained: 'email_complained', complaint: 'email_complained',
  opted_out: 'email_opted_out', blocked: 'email_opted_out',
  provider_rejected: 'email_provider_rejected', provider_error: 'email_provider_rejected', domain_not_verified: 'email_domain_not_verified',
  not_configured: 'email_not_configured', provider: 'email_not_configured', smtp_host_not_allowed: 'email_not_configured',
  smtp_auth: 'email_smtp_auth', provider_auth: 'email_smtp_auth',
  provider_unreachable: 'email_provider_unreachable', provider_unavailable: 'email_provider_unreachable',
  provider_rate_limit: 'email_provider_rate_limit', provider_quota: 'email_provider_quota',
  plan_feature: 'email_plan', account_suspended: 'email_account_suspended', limit: 'email_quota', plan_limit: 'email_quota',
  empty: 'email_invalid_request', too_long: 'email_invalid_request', validation: 'email_invalid_request',
  campaign_cancelled: 'email_campaign_cancelled', cancelled: 'email_campaign_cancelled', campaign_failed: 'email_campaign_failed', start_failed: 'email_campaign_failed',
}

/** The reason key of a failed / bounced email (code first, then the raw message). */
export function emailFailureReason(code: unknown, message?: unknown): EmailReason {
  const c = normaliseCode(code)
  if (c && EMAIL_CODES[c]) return EMAIL_CODES[c]
  const fromCode = c ? emailErrorCode(c) : null
  if (fromCode && EMAIL_CODES[fromCode]) return EMAIL_CODES[fromCode]
  const text = typeof message === 'string' ? message : ''
  if (text) {
    const m = emailErrorCode(text)
    if (EMAIL_CODES[m]) return EMAIL_CODES[m]
    if (/bounce/i.test(text)) return 'email_hard_bounce'
    if (/spam|complain/i.test(text)) return 'email_complained'
  }
  return 'email_unknown'
}

/** Short code stored in error_code for a group / Channel send error (WABEK code + the bridge's raw message). */
export function groupErrorCode(error: unknown, detail?: unknown): string {
  const e = String(error ?? '').trim().toLowerCase()
  const d = String(detail ?? '')
  if (e && e !== 'send_failed' && /^[a-z][a-z0-9_]{1,40}$/.test(e)) return e
  if (/too large|too big|file size|payload too large|\b413\b|exceeds? (the )?(maximum|limit)/i.test(d)) return 'media_too_large'
  if (/unsafe|not allowed|private (ip|address)|invalid url|https only|download|fetch media|media/i.test(d)) return 'media_error'
  if (/rate[- ]?(over)?limit|too many|\b429\b/i.test(d)) return 'rate_limited'
  if (/not-authori[sz]ed|forbidden|\b403\b|not (an )?admin/i.test(d)) return 'admins_only'
  if (/item-not-found|group.*not found|\b404\b/i.test(d)) return 'group_not_found'
  if (/not connected|connection closed|logged ?out/i.test(d)) return 'not_connected'
  if (/instance not found|restore failed/i.test(d)) return 'session_missing'
  if (/not configured|server unreachable|ECONNREFUSED|ETIMEDOUT|fetch failed|did not answer/i.test(d)) return 'wa_server_unreachable'
  return e || 'send_failed'
}

const GROUP_CODES: Record<string, GroupReason> = {
  admins_only: 'group_not_admin', not_admin: 'group_not_admin',
  not_in_group: 'group_left', left: 'group_left',
  group_not_found: 'group_not_found', not_found: 'group_not_found',
  not_connected: 'group_disconnected', session_missing: 'group_disconnected', instance_not_found: 'group_disconnected', number_removed: 'group_disconnected',
  wa_server_unreachable: 'group_server_unreachable', wa_server_missing: 'group_server_unreachable', wa_server_error: 'group_server_unreachable', wa_server_outdated: 'group_server_unreachable',
  media_too_large: 'group_media_too_large', media_error: 'group_media_error', invalid_media: 'group_media_error',
  rate_limited: 'group_rate_limited', daily_cap: 'group_daily_cap',
  not_channel_admin: 'group_channel_not_owned', channel_not_owned: 'group_channel_not_owned',
  plan_feature: 'group_plan', account_suspended: 'group_account_suspended',
  text_required: 'group_invalid_content', text_too_long: 'group_invalid_content',
}

/** The reason key of a failed group message / Channel post. */
export function groupFailureReason(code: unknown, message?: unknown): GroupReason {
  const c = normaliseCode(code)
  if (c && GROUP_CODES[c]) return GROUP_CODES[c]
  const refined = groupErrorCode(c && c !== 'send_failed' ? null : c, message)
  return GROUP_CODES[refined] || 'group_unknown'
}
