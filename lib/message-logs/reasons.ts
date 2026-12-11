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
  'disconnected', 'wa_web_unreachable',
  // WABEK checks
  'plan_limit', 'opted_out', 'blocked_contact', 'budget_cap', 'no_instance', 'validation', 'api_plan', 'api_permission', 'rate_limited_api', 'duplicate_request',
  // Generic
  'meta_unavailable', 'meta_generic', 'unknown',
] as const
export type FailureReason = (typeof FAILURE_REASONS)[number]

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
  plan_limit: 'plan_limit', opted_out: 'opted_out', blocked: 'blocked_contact', budget_cap: 'budget_cap',
  outside_window: 'outside_window', no_instance: 'no_instance', instance_not_connected: 'disconnected',
  missing_to: 'validation', missing_message: 'validation', validation: 'validation', invalid_phone: 'invalid_recipient', invalid_request: 'validation',
  plan_no_api: 'api_plan', api_not_in_plan: 'api_plan', permission_denied: 'api_permission', member_forbidden: 'api_permission', api_key_permission: 'api_permission',
  rate_limited: 'rate_limited_api', too_many_requests: 'rate_limited_api', idempotency_in_progress: 'duplicate_request',
  wa_web_disconnected: 'disconnected', wa_web_unreachable: 'wa_web_unreachable', wa_web_rate_limit: 'rate_limit',
  wa_web_not_on_whatsapp: 'not_on_whatsapp', wa_web_failed: 'unknown', send_failed: 'unknown',
}

// Text patterns for errors that only come with a message (WhatsApp Web, older rows).
const TEXT_RULES: Array<[RegExp, FailureReason]> = [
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
  if (/server unreachable|not configured|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(m)) return 'wa_web_unreachable'
  if (/rate[- ]?(over)?limit|too many|\(429\)/i.test(m)) return 'wa_web_rate_limit'
  return 'wa_web_failed'
}

/** Meta's error code from an axios error of the Graph API, if any. */
export function metaErrorCode(err: unknown): string | null {
  const e = err as { response?: { data?: { error?: { code?: unknown; error_subcode?: unknown } } } } | null
  const code = e?.response?.data?.error?.code
  return code === undefined || code === null ? null : String(code)
}
