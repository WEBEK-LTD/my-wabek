// Platform keys — the third-party credentials the platform owner manages in
// /admin/platform-keys (pure: no server imports, safe for tests and the admin UI).
//
// Each key is read with lib/platform-keys.ts platformKey(name): the encrypted
// value saved in the dashboard wins, else process.env[name], else ''.
//
// Core infrastructure secrets are NOT here and stay env-only: Supabase,
// JWT_SECRET, RESELLER_SECRETS_KEY (it encrypts these values), CRON_SECRET,
// Stripe, APNs / FCM, VAPID, Netlify, SMTP, OTP / OAuth state secrets, and the
// optional Google Play RTDN fallback token (GOOGLE_PLAY_RTDN_TOKEN).
// The Google Play service account (GOOGLE_PLAY_SERVICE_ACCOUNT_JSON) IS a
// platform key: the owner pastes the JSON key here instead of in Netlify.

export type PlatformProviderId =
  | 'meta' | 'google_business' | 'google_calendar' | 'google_sheets'
  | 'login_google' | 'login_facebook' | 'login_github'
  | 'openai' | 'anthropic' | 'deepseek' | 'speech' | 'voice' | 'commerce' | 'google_play'

export type PlatformKeyKind = 'id' | 'secret' | 'token' | 'url'

export interface PlatformKeyDef {
  name: string
  provider: PlatformProviderId
  /** id / url values are identifiers; secret / token values are credentials. */
  kind: PlatformKeyKind
  /** The admin can generate a random value in the browser (verify tokens, shared secrets). */
  generate?: boolean
  /** A Google service-account JSON key: multiline paste, validated, shown only as its client_email. */
  format?: 'service_account_json'
}

export const PLATFORM_PROVIDERS: PlatformProviderId[] = [
  'meta', 'google_business', 'google_calendar', 'google_sheets',
  'login_google', 'login_facebook', 'login_github',
  'openai', 'anthropic', 'deepseek', 'speech', 'voice', 'commerce', 'google_play',
]

export const PLATFORM_KEYS: PlatformKeyDef[] = [
  // Meta — WhatsApp Embedded Signup, Cloud API webhooks, WhatsApp Flows, Messenger / Instagram
  { name: 'META_APP_ID', provider: 'meta', kind: 'id' },
  { name: 'META_APP_SECRET', provider: 'meta', kind: 'secret' },
  { name: 'META_CONFIG_ID', provider: 'meta', kind: 'id' },
  { name: 'WHATSAPP_WEBHOOK_VERIFY_TOKEN', provider: 'meta', kind: 'token', generate: true },
  { name: 'META_CHANNELS_APP_ID', provider: 'meta', kind: 'id' },
  { name: 'META_CHANNELS_APP_SECRET', provider: 'meta', kind: 'secret' },
  { name: 'META_CHANNELS_VERIFY_TOKEN', provider: 'meta', kind: 'token', generate: true },
  // Google OAuth clients
  { name: 'GOOGLE_BUSINESS_CLIENT_ID', provider: 'google_business', kind: 'id' },
  { name: 'GOOGLE_BUSINESS_CLIENT_SECRET', provider: 'google_business', kind: 'secret' },
  { name: 'GOOGLE_CALENDAR_CLIENT_ID', provider: 'google_calendar', kind: 'id' },
  { name: 'GOOGLE_CALENDAR_CLIENT_SECRET', provider: 'google_calendar', kind: 'secret' },
  { name: 'GOOGLE_SHEETS_CLIENT_ID', provider: 'google_sheets', kind: 'id' },
  { name: 'GOOGLE_SHEETS_CLIENT_SECRET', provider: 'google_sheets', kind: 'secret' },
  // Sign-in with Google / Facebook / GitHub (lib/social-login.ts): both keys of one → the site does it itself
  { name: 'LOGIN_GOOGLE_CLIENT_ID', provider: 'login_google', kind: 'id' },
  { name: 'LOGIN_GOOGLE_CLIENT_SECRET', provider: 'login_google', kind: 'secret' },
  { name: 'LOGIN_FACEBOOK_CLIENT_ID', provider: 'login_facebook', kind: 'id' },
  { name: 'LOGIN_FACEBOOK_CLIENT_SECRET', provider: 'login_facebook', kind: 'secret' },
  { name: 'LOGIN_GITHUB_CLIENT_ID', provider: 'login_github', kind: 'id' },
  { name: 'LOGIN_GITHUB_CLIENT_SECRET', provider: 'login_github', kind: 'secret' },
  // AI
  { name: 'OPENAI_API_KEY', provider: 'openai', kind: 'secret' },
  { name: 'ANTHROPIC_API_KEY', provider: 'anthropic', kind: 'secret' },
  { name: 'DEEPSEEK_API_KEY', provider: 'deepseek', kind: 'secret' },
  { name: 'AI_STT_BASE_URL', provider: 'speech', kind: 'url' },
  { name: 'AI_STT_API_KEY', provider: 'speech', kind: 'secret' },
  // AI voice bot + personalised videos (separate service, voice-service/)
  { name: 'VOICE_SERVICE_URL', provider: 'voice', kind: 'url' },
  { name: 'VOICE_SERVICE_SECRET', provider: 'voice', kind: 'token', generate: true },
  // Store / accounting OAuth apps (lib/integrations/registry.ts oauthEnv) + webhook secrets
  { name: 'SALLA_CLIENT_ID', provider: 'commerce', kind: 'id' },
  { name: 'SALLA_CLIENT_SECRET', provider: 'commerce', kind: 'secret' },
  { name: 'SALLA_WEBHOOK_SECRET', provider: 'commerce', kind: 'secret' },
  { name: 'ZID_CLIENT_ID', provider: 'commerce', kind: 'id' },
  { name: 'ZID_CLIENT_SECRET', provider: 'commerce', kind: 'secret' },
  { name: 'ZID_WEBHOOK_SECRET', provider: 'commerce', kind: 'secret' },
  { name: 'BOSTA_WEBHOOK_SECRET', provider: 'commerce', kind: 'secret' },
  { name: 'XERO_CLIENT_ID', provider: 'commerce', kind: 'id' },
  { name: 'XERO_CLIENT_SECRET', provider: 'commerce', kind: 'secret' },
  { name: 'QUICKBOOKS_CLIENT_ID', provider: 'commerce', kind: 'id' },
  { name: 'QUICKBOOKS_CLIENT_SECRET', provider: 'commerce', kind: 'secret' },
  { name: 'FOODICS_CLIENT_ID', provider: 'commerce', kind: 'id' },
  { name: 'FOODICS_CLIENT_SECRET', provider: 'commerce', kind: 'secret' },
  { name: 'ZOHO_CLIENT_ID', provider: 'commerce', kind: 'id' },
  { name: 'ZOHO_CLIENT_SECRET', provider: 'commerce', kind: 'secret' },
  // Google Play Billing (Android in-app subscriptions): service account with Play Console access
  { name: 'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON', provider: 'google_play', kind: 'secret', format: 'service_account_json' },
]

/** Names that must never become dashboard-managed (defence in depth for the API). */
export const ENV_ONLY_PATTERN = /^(NEXT_PUBLIC_|SUPABASE|JWT_|RESELLER_SECRETS_KEY$|CRON_SECRET$|STRIPE|APNS_|FCM_|VAPID|NETLIFY|SMTP_|OTP_|OAUTH_STATE|WABEK_|SERVER_SECRET$|EMAIL_TRACKING|LINK_IP_SALT|WA_WEB_SERVER|GOOGLE_PLAY_RTDN_TOKEN$|GOOGLE_PLAY_PACKAGE_NAME$)/

const BY_NAME = new Map(PLATFORM_KEYS.map(k => [k.name, k]))

export type PlatformKeyName = string

export function platformKeyDef(name: string): PlatformKeyDef | null {
  return BY_NAME.get(name) || null
}
export const isPlatformKeyName = (name: unknown): name is string => typeof name === 'string' && BY_NAME.has(name)

export const keysOf = (provider: PlatformProviderId) => PLATFORM_KEYS.filter(k => k.provider === provider)

// ── Storage naming ──────────────────────────────────────────────────────────
/** system_settings.key for a platform key (reserved in lib/settings.ts). */
export const SETTING_PREFIX = 'platform_key:'
export const settingKeyFor = (name: string) => `${SETTING_PREFIX}${name}`
export const nameFromSettingKey = (key: string) => (key.startsWith(SETTING_PREFIX) ? key.slice(SETTING_PREFIX.length) : null)
/** AAD for lib/secret-box: binds the ciphertext to its row. */
export const aadFor = (name: string) => `system_settings:${settingKeyFor(name)}`

// ── Precedence + masking (pure) ─────────────────────────────────────────────
export type KeySource = 'dashboard' | 'env' | 'missing'

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** Dashboard value wins, then the env var, else ''. */
export function resolveKey(stored: string | null | undefined, env: string | null | undefined): { value: string; source: KeySource } {
  const s = clean(stored)
  if (s) return { value: s, source: 'dashboard' }
  const e = clean(env)
  if (e) return { value: e, source: 'env' }
  return { value: '', source: 'missing' }
}

export const MASK = '••••'

/** Never the plain value: "••••" plus the last 4 characters when the value is long enough. */
export function maskKeyValue(value: string): string {
  if (!value) return ''
  return MASK + (value.length > 8 ? value.slice(-4) : '')
}

export interface KeyStatus {
  name: string
  provider: PlatformProviderId
  kind: PlatformKeyKind
  generate: boolean
  source: KeySource
  masked: string
  /** Set in the dashboard (even when the env var is also set). */
  stored: boolean
  /** The env var is set (it is the fallback when the dashboard value is removed). */
  envSet: boolean
  format?: 'service_account_json'
}

export function describeKey(def: PlatformKeyDef, stored: string | null | undefined, env: string | null | undefined): KeyStatus {
  const r = resolveKey(stored, env)
  // A service-account key is shown only as its client_email (never any part of the private key).
  const masked = def.format === 'service_account_json' && r.value
    ? (parseServiceAccountJson(r.value)?.client_email || MASK)
    : maskKeyValue(r.value)
  return {
    name: def.name, provider: def.provider, kind: def.kind, generate: !!def.generate,
    source: r.source, masked, stored: !!clean(stored), envSet: !!clean(env),
    ...(def.format ? { format: def.format } : {}),
  }
}

/**
 * A Google service-account JSON key (as downloaded from Cloud Console, or
 * base64 of it): type "service_account", client_email, private_key (PEM).
 */
export function parseServiceAccountJson(raw: string): { client_email: string; private_key: string; project_id: string | null; json: string } | null {
  const text = raw.trim()
  let j: Record<string, unknown>
  try {
    j = JSON.parse(text.startsWith('{') ? text : (typeof Buffer !== 'undefined' ? Buffer.from(text, 'base64').toString('utf8') : atob(text)))
  } catch { return null }
  if (!j || typeof j !== 'object') return null
  const email = typeof j.client_email === 'string' ? j.client_email.trim() : ''
  const key = typeof j.private_key === 'string' ? j.private_key.replace(/\\n/g, '\n') : ''
  if (j.type !== 'service_account' || !/^[^@\s]+@[a-z0-9.-]+\.gserviceaccount\.com$/i.test(email)) return null
  if (!/-----BEGIN (RSA )?PRIVATE KEY-----/.test(key) || !/-----END (RSA )?PRIVATE KEY-----/.test(key)) return null
  return { client_email: email, private_key: key, project_id: typeof j.project_id === 'string' ? j.project_id : null, json: JSON.stringify(j) }
}

// ── Validation of a new value ───────────────────────────────────────────────
export type KeyValueError = 'empty' | 'too_long' | 'invalid_chars' | 'invalid_url' | 'invalid_id' | 'masked' | 'invalid_service_account'

export function validateKeyValue(def: PlatformKeyDef, raw: unknown): { ok: true; value: string } | { ok: false; error: KeyValueError } {
  if (typeof raw !== 'string') return { ok: false, error: 'empty' }
  const v = raw.trim()
  if (!v) return { ok: false, error: 'empty' }
  if (v.startsWith(MASK) || v.includes('••')) return { ok: false, error: 'masked' }
  if (def.format === 'service_account_json') {
    if (v.length > 16384) return { ok: false, error: 'too_long' }
    const sa = parseServiceAccountJson(v)
    // Stored as compact JSON (one line), whatever was pasted.
    return sa ? { ok: true, value: sa.json } : { ok: false, error: 'invalid_service_account' }
  }
  if (v.length > 4096) return { ok: false, error: 'too_long' }
  if (/[\s\u0000-\u001f\u007f]/.test(v)) return { ok: false, error: 'invalid_chars' }
  if (def.kind === 'url') {
    try {
      const u = new URL(v)
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'invalid_url' }
    } catch { return { ok: false, error: 'invalid_url' } }
    return { ok: true, value: v.replace(/\/+$/, '') }
  }
  if (/^META_(CHANNELS_)?APP_ID$|^META_CONFIG_ID$|^LOGIN_FACEBOOK_CLIENT_ID$/.test(def.name) && !/^\d{1,30}$/.test(v)) return { ok: false, error: 'invalid_id' }
  return { ok: true, value: v }
}

// ── URLs the owner pastes on the provider side ──────────────────────────────
export interface ProviderUrl { id: string; value: string }

export function providerUrls(provider: PlatformProviderId, base: string): ProviderUrl[] {
  const b = base.replace(/\/+$/, '')
  switch (provider) {
    case 'meta': return [
      { id: 'whatsappWebhook', value: `${b}/api/whatsapp/webhook` },
      { id: 'channelsWebhook', value: `${b}/api/channels/webhooks/meta` },
      { id: 'metaOauthRedirect', value: `${b}/api/whatsapp/meta-oauth-callback` },
      { id: 'channelsOauthRedirect', value: `${b}/api/channels/meta/callback` },
      { id: 'appDomain', value: new URL(b).host },
    ]
    case 'google_business': return [{ id: 'oauthRedirect', value: `${b}/api/google-reviews/callback` }]
    case 'google_calendar': return [{ id: 'oauthRedirect', value: `${b}/api/appointments/google/callback` }]
    case 'google_sheets': return [{ id: 'oauthRedirect', value: `${b}/api/zapier/sheets/google/callback` }]
    case 'login_google': case 'login_facebook': case 'login_github': return [{ id: 'oauthRedirect', value: `${b}/api/auth/oauth/callback` }]
    case 'voice': return [{ id: 'voiceAppUrl', value: b }]
    case 'google_play': return [{ id: 'rtdnEndpoint', value: `${b}/api/billing/google-notifications` }]
    case 'commerce': return ['salla', 'zid', 'xero', 'quickbooks', 'foodics', 'zoho'].map(p => ({ id: `oauthRedirect_${p}`, value: `${b}/api/integrations/oauth/callback/${p}` }))
    default: return []
  }
}

/** Providers with a cheap live check in /api/admin/platform-keys (POST test). */
export const TESTABLE: PlatformProviderId[] = ['meta', 'google_business', 'google_calendar', 'google_sheets', 'login_google', 'login_facebook', 'login_github', 'openai', 'anthropic', 'deepseek', 'voice', 'google_play']
