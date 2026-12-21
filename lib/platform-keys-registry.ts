// Platform keys — the third-party credentials the platform owner manages in
// /admin/platform-keys (pure: no server imports, safe for tests and the admin UI).
//
// Each key is read with lib/platform-keys.ts platformKey(name): the encrypted
// value saved in the dashboard wins, else process.env[name], else ''.
//
// Core infrastructure secrets are NOT here and stay env-only: Supabase,
// JWT_SECRET, RESELLER_SECRETS_KEY (it encrypts these values), CRON_SECRET,
// Stripe, Google Play billing (GOOGLE_PLAY_SERVICE_ACCOUNT_JSON, GOOGLE_PLAY_RTDN_TOKEN),
// APNs / FCM, VAPID, Netlify, SMTP, OTP / OAuth state secrets.

export type PlatformProviderId =
  | 'meta' | 'google_business' | 'google_calendar' | 'google_sheets'
  | 'openai' | 'anthropic' | 'deepseek' | 'speech' | 'voice' | 'commerce'

export type PlatformKeyKind = 'id' | 'secret' | 'token' | 'url'

export interface PlatformKeyDef {
  name: string
  provider: PlatformProviderId
  /** id / url values are identifiers; secret / token values are credentials. */
  kind: PlatformKeyKind
  /** The admin can generate a random value in the browser (verify tokens, shared secrets). */
  generate?: boolean
}

export const PLATFORM_PROVIDERS: PlatformProviderId[] = [
  'meta', 'google_business', 'google_calendar', 'google_sheets',
  'openai', 'anthropic', 'deepseek', 'speech', 'voice', 'commerce',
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
]

/** Names that must never become dashboard-managed (defence in depth for the API). */
export const ENV_ONLY_PATTERN = /^(NEXT_PUBLIC_|SUPABASE|JWT_|RESELLER_SECRETS_KEY$|CRON_SECRET$|STRIPE|APNS_|FCM_|VAPID|NETLIFY|SMTP_|OTP_|OAUTH_STATE|WABEK_|SERVER_SECRET$|EMAIL_TRACKING|LINK_IP_SALT|WA_WEB_SERVER|GOOGLE_PLAY_)/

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
}

export function describeKey(def: PlatformKeyDef, stored: string | null | undefined, env: string | null | undefined): KeyStatus {
  const r = resolveKey(stored, env)
  return {
    name: def.name, provider: def.provider, kind: def.kind, generate: !!def.generate,
    source: r.source, masked: maskKeyValue(r.value), stored: !!clean(stored), envSet: !!clean(env),
  }
}

// ── Validation of a new value ───────────────────────────────────────────────
export type KeyValueError = 'empty' | 'too_long' | 'invalid_chars' | 'invalid_url' | 'invalid_id' | 'masked'

export function validateKeyValue(def: PlatformKeyDef, raw: unknown): { ok: true; value: string } | { ok: false; error: KeyValueError } {
  if (typeof raw !== 'string') return { ok: false, error: 'empty' }
  const v = raw.trim()
  if (!v) return { ok: false, error: 'empty' }
  if (v.startsWith(MASK) || v.includes('••')) return { ok: false, error: 'masked' }
  if (v.length > 4096) return { ok: false, error: 'too_long' }
  if (/[\s\u0000-\u001f\u007f]/.test(v)) return { ok: false, error: 'invalid_chars' }
  if (def.kind === 'url') {
    try {
      const u = new URL(v)
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'invalid_url' }
    } catch { return { ok: false, error: 'invalid_url' } }
    return { ok: true, value: v.replace(/\/+$/, '') }
  }
  if (/^META_(CHANNELS_)?APP_ID$|^META_CONFIG_ID$/.test(def.name) && !/^\d{1,30}$/.test(v)) return { ok: false, error: 'invalid_id' }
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
    case 'voice': return [{ id: 'voiceAppUrl', value: b }]
    case 'commerce': return ['salla', 'zid', 'xero', 'quickbooks', 'foodics', 'zoho'].map(p => ({ id: `oauthRedirect_${p}`, value: `${b}/api/integrations/oauth/callback/${p}` }))
    default: return []
  }
}

/** Providers with a cheap live check in /api/admin/platform-keys (POST test). */
export const TESTABLE: PlatformProviderId[] = ['meta', 'google_business', 'google_calendar', 'google_sheets', 'openai', 'anthropic', 'deepseek', 'voice']
