// Admin "Log in as user" (support access) — the pure rules. No server
// imports, so tests/impersonation/*.test.ts can load it directly.
//
//   - claims: what an impersonation session token carries (`imp`, `imp_reason`…)
//   - expiry: 60 minutes per grant, "extend" up to a hard cap of 4 hours
//   - refusal rules: who may be impersonated
//   - block list: what an impersonation session may never do (ONE list,
//     enforced centrally in lib/auth.ts getAuthUser)
//
// The server side (sessions, cookies, audit, notifications) lives in
// lib/impersonation/server.ts.

export const IMP_TTL_MS = 60 * 60_000
export const IMP_MAX_MS = 4 * 60 * 60_000
export const REASON_MIN = 3
export const REASON_MAX = 300
/** Starts allowed per admin per hour. */
export const START_RATE = { max: 10, windowSeconds: 3600 }

export const ADMIN_COOKIE = 'wabek_admin_token'
/** Not secret: tells the dashboard that a support session is active (for a clean exit on expiry). */
export const MARKER_COOKIE = 'wabek_imp'
/** The admin cookie is only ever sent to these endpoints. */
export const ADMIN_COOKIE_PATH = '/api/admin/impersonate'
/** Label of the auth_sessions row (Settings → Security). */
export const SESSION_DEVICE_LABEL = 'Support access by WABEK'
export const SESSION_METHOD = 'support'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

// ── Claims ───────────────────────────────────────────────────────────────────
export interface ImpersonationClaims {
  /** The admin's user id. */
  imp: string
  /** Why (shown in the banner, the audit trails and the notification). */
  imp_reason: string
  /** impersonation_sessions.id */
  imp_id: string
  /** Start of the support session (unix seconds) — the 4 h cap counts from here. */
  imp_start: number
}

export interface Impersonation {
  adminId: string
  reason: string
  id: string
  startedAt: number // ms
  expiresAt: number | null // ms (the token's exp)
}

/** The claims to add to a session token. Throws on invalid input (programming error). */
export function impersonationClaims(p: { adminId: string; reason: string; id: string; startedAt: number }): ImpersonationClaims {
  if (!isUuid(p.adminId) || !isUuid(p.id)) throw new Error('impersonation claims: invalid ids')
  const reason = normalizeReason(p.reason)
  if (!reason) throw new Error('impersonation claims: invalid reason')
  return { imp: p.adminId, imp_reason: reason, imp_id: p.id, imp_start: Math.floor(p.startedAt / 1000) }
}

/**
 * Reads the impersonation claims of a verified token. null = a normal
 * session. A token with a malformed `imp` (any of the fields missing) is
 * reported as `invalid` and must be rejected, never treated as normal.
 */
export function readImpersonation(claims: Record<string, unknown> | null | undefined): Impersonation | null | 'invalid' {
  if (!claims || claims.imp === undefined || claims.imp === null) return null
  const { imp, imp_reason, imp_id, imp_start, exp } = claims
  if (!isUuid(imp) || !isUuid(imp_id) || typeof imp_reason !== 'string' || !imp_reason.trim()
    || typeof imp_start !== 'number' || !Number.isFinite(imp_start)) return 'invalid'
  const startedAt = imp_start * 1000
  const expiresAt = typeof exp === 'number' ? exp * 1000 : null
  // A token can never outlive the hard cap, whatever its exp says.
  if (expiresAt === null || expiresAt > startedAt + IMP_MAX_MS + 60_000) return 'invalid'
  return { adminId: imp, reason: imp_reason.slice(0, REASON_MAX), id: imp_id, startedAt, expiresAt }
}

export function normalizeReason(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  // One line, no control characters.
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (s.length < REASON_MIN) return null
  return s.slice(0, REASON_MAX)
}

// ── Expiry / extend ──────────────────────────────────────────────────────────
/** Expiry of a grant made at `now` for a session started at `startedAt` (ms). */
export function grantExpiry(startedAt: number, now: number): number {
  return Math.min(now + IMP_TTL_MS, startedAt + IMP_MAX_MS)
}

export type ExtendResult =
  | { ok: true; expiresAt: number }
  | { ok: false; code: 'expired' | 'cap_reached' }

/**
 * Extending gives another 60 minutes from now, never past start + 4 h. Refused
 * once the session has expired or when it would not gain at least a minute.
 */
export function extendExpiry(startedAt: number, currentExpiresAt: number, now: number): ExtendResult {
  if (now >= currentExpiresAt || now >= startedAt + IMP_MAX_MS) return { ok: false, code: 'expired' }
  const next = grantExpiry(startedAt, now)
  if (next - currentExpiresAt < 60_000) return { ok: false, code: 'cap_reached' }
  return { ok: true, expiresAt: next }
}

export function canExtend(startedAt: number, currentExpiresAt: number, now: number): boolean {
  return extendExpiry(startedAt, currentExpiresAt, now).ok
}

// ── Refusal rules ────────────────────────────────────────────────────────────
export interface TargetRow {
  id: string
  role?: string | null
  is_active?: boolean | null
  sub_account_of?: string | null
  deletion_requested_at?: string | null
}

export type StartRefusal =
  | 'invalid_reason' | 'not_found' | 'self' | 'target_admin' | 'target_suspended'
  | 'target_deleted' | 'already_impersonating' | 'owner_not_found'

export type StartDecision =
  | { ok: true; accountId: string; viaMember: boolean }
  | { ok: false; code: StartRefusal; status: number }

/**
 * Who may be impersonated. `target` is the user the admin picked; `owner`
 * its account owner when the target is a team member (sub_account_of), else
 * null. Team members are mapped to their owner account: support access works
 * on the account, never inside one person's login.
 *
 * Suspended accounts are refused: getAuthUser rejects every session of a
 * suspended account, so a support session could not work, and lifting the
 * suspension is a separate, audited admin action.
 */
export function decideStart(p: {
  adminId: string
  reason: unknown
  alreadyImpersonating: boolean
  target: TargetRow | null
  owner: TargetRow | null
}): StartDecision {
  if (p.alreadyImpersonating) return { ok: false, code: 'already_impersonating', status: 409 }
  if (!normalizeReason(p.reason)) return { ok: false, code: 'invalid_reason', status: 400 }
  const t = p.target
  if (!t) return { ok: false, code: 'not_found', status: 404 }
  let account = t
  let viaMember = false
  if (t.sub_account_of) {
    if (!p.owner || p.owner.id !== t.sub_account_of) return { ok: false, code: 'owner_not_found', status: 404 }
    account = p.owner
    viaMember = true
  }
  for (const row of viaMember ? [t, account] : [account]) {
    if (row.id === p.adminId) return { ok: false, code: 'self', status: 400 }
    if (row.role === 'admin') return { ok: false, code: 'target_admin', status: 403 }
  }
  if (account.deletion_requested_at) return { ok: false, code: 'target_deleted', status: 409 }
  if (account.is_active === false) return { ok: false, code: 'target_suspended', status: 409 }
  return { ok: true, accountId: account.id, viaMember }
}

// ── Block list ───────────────────────────────────────────────────────────────
export type BlockGroup =
  | 'admin' | 'credentials' | 'account_deletion' | 'api_key_secrets' | 'billing'
  | 'sessions' | 'privacy_exports' | 'legal' | 'access_grants'

export interface BlockRule {
  id: string
  group: BlockGroup
  /** '*' = every method; otherwise the methods blocked. */
  methods: '*' | readonly string[]
  /** Exact path, or a prefix when it ends with '/**'. `*` matches one path segment. */
  path: string
}

const W = ['POST', 'PUT', 'PATCH', 'DELETE'] as const

/**
 * What a support (impersonation) session may never do. Everything else —
 * integrations, numbers, settings, inbox, automations — is allowed: fixing
 * those is the point of support access.
 */
export const IMPERSONATION_BLOCKS: readonly BlockRule[] = [
  // An admin acting as a user keeps no admin powers (except leaving / extending the support session).
  { id: 'admin_api', group: 'admin', methods: '*', path: '/api/admin/**' },

  // Password, email, 2FA, passkeys, SSO — and every sign-in flow.
  { id: 'auth_flows', group: 'credentials', methods: '*', path: '/api/auth/**' },
  { id: 'password', group: 'credentials', methods: W, path: '/api/settings/password' },
  { id: 'two_factor', group: 'credentials', methods: W, path: '/api/settings/security' },
  { id: 'trusted_devices', group: 'credentials', methods: W, path: '/api/settings/devices/**' },
  { id: 'email_change', group: 'credentials', methods: W, path: '/api/settings/email/**' },
  { id: 'passkeys', group: 'credentials', methods: '*', path: '/api/settings/passkeys/**' },
  { id: 'login_security', group: 'credentials', methods: W, path: '/api/governance/security' },
  { id: 'sso', group: 'credentials', methods: W, path: '/api/governance/security/sso' },
  { id: 'ip_recovery', group: 'credentials', methods: '*', path: '/api/governance/security/ip-recovery' },
  { id: 'number_pin', group: 'credentials', methods: ['GET'], path: '/api/whatsapp/instances/*/register' },

  // Deleting the account (web + app). The whole mobile API is web-only-excluded below.
  { id: 'delete_account', group: 'account_deletion', methods: '*', path: '/api/settings/delete-account' },
  { id: 'mobile_api', group: 'account_deletion', methods: '*', path: '/api/mobile/**' },

  // API key secrets: listing named keys is fine; creating one (shows the secret) and the default key are not.
  { id: 'api_key_create', group: 'api_key_secrets', methods: ['POST'], path: '/api/settings/api-keys' },
  { id: 'default_api_key', group: 'api_key_secrets', methods: '*', path: '/api/settings/default-api-key' },

  // Payment methods and subscriptions (Stripe, Wix, Apple/Google IAP via /api/mobile).
  { id: 'billing', group: 'billing', methods: W, path: '/api/billing' },
  { id: 'billing_gift', group: 'billing', methods: W, path: '/api/billing/redeem-gift' },
  { id: 'wix_billing', group: 'billing', methods: W, path: '/api/wix/billing' },
  { id: 'reseller_stripe', group: 'billing', methods: W, path: '/api/reseller/own-stripe' },
  { id: 'reseller_stripe_connect', group: 'billing', methods: '*', path: '/api/reseller/stripe-connect/**' },

  // Logging out other sessions (sign-in sessions, paired extension browsers).
  { id: 'sessions_revoke', group: 'sessions', methods: W, path: '/api/governance/security/sessions' },
  { id: 'extension_sessions', group: 'sessions', methods: W, path: '/api/extension/sessions/**' },

  // Privacy / DSR exports (and the irreversible erase), full-account backup downloads.
  { id: 'dsr_export', group: 'privacy_exports', methods: '*', path: '/api/governance/privacy/contacts/*/export' },
  { id: 'dsr_erase', group: 'privacy_exports', methods: W, path: '/api/governance/privacy/contacts/*/erase' },
  { id: 'consent_export', group: 'privacy_exports', methods: '*', path: '/api/governance/privacy/consent/export' },
  { id: 'backup_download', group: 'privacy_exports', methods: ['GET'], path: '/api/governance/backups/*' },

  // Accepting legal terms (no endpoint today; reserved so a future one is covered).
  { id: 'legal_accept', group: 'legal', methods: W, path: '/api/legal/**' },

  // Anything that would create access outliving the support session.
  { id: 'team_invite', group: 'access_grants', methods: ['POST'], path: '/api/team' },
  { id: 'team_invite_accept', group: 'access_grants', methods: '*', path: '/api/team/invite/**' },
  { id: 'workspaces', group: 'access_grants', methods: W, path: '/api/governance/workspaces/**' },
  { id: 'extension_pairing', group: 'access_grants', methods: W, path: '/api/extension/pairing' },
  { id: 'extension_pair', group: 'access_grants', methods: W, path: '/api/extension/pair' },
]

/** The only /api/admin endpoints a support session may call. */
export const ADMIN_ALLOWED_DURING_IMPERSONATION = ['/api/admin/impersonate/stop', '/api/admin/impersonate/extend'] as const
/** Sign-out of the support session itself stays possible (it ends the support session). */
const AUTH_ALLOWED_DURING_IMPERSONATION = ['/api/auth/me'] as const

/** Lower-cased, decoded, no query string, no trailing or doubled slashes. null = unparseable (blocked). */
export function normalizeApiPath(url: string): string | null {
  let p = String(url || '').split('?')[0].split('#')[0]
  try {
    // Twice: a double-encoded "%2561dmin" must not slip past the list.
    p = decodeURIComponent(decodeURIComponent(p))
  } catch {
    return null
  }
  p = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase()
  // No dot segments.
  const parts: string[] = []
  for (const seg of p.split('/')) {
    if (seg === '.' || seg === '') continue
    if (seg === '..') { parts.pop(); continue }
    parts.push(seg)
  }
  return '/' + parts.join('/')
}

function pathMatches(rule: string, path: string): boolean {
  const prefix = rule.endsWith('/**')
  const rs = (prefix ? rule.slice(0, -3) : rule).split('/').filter(Boolean)
  const ps = path.split('/').filter(Boolean)
  if (prefix ? ps.length < rs.length : ps.length !== rs.length) return false
  return rs.every((seg, i) => seg === '*' || seg === ps[i])
}

/** The rule that blocks `method path` during a support session, or null when allowed. */
export function impersonationBlock(method: string | undefined, url: string | undefined): BlockRule | null {
  const path = normalizeApiPath(url || '')
  const m = String(method || 'GET').toUpperCase()
  if (path === null) return IMPERSONATION_BLOCKS[0]
  if ((ADMIN_ALLOWED_DURING_IMPERSONATION as readonly string[]).includes(path)) return null
  if ((AUTH_ALLOWED_DURING_IMPERSONATION as readonly string[]).includes(path)) return null
  for (const r of IMPERSONATION_BLOCKS) {
    if (r.methods !== '*' && !r.methods.includes(m)) continue
    if (pathMatches(r.path, path)) return r
  }
  return null
}

export const isWriteMethod = (m: string | undefined) => !['GET', 'HEAD', 'OPTIONS'].includes(String(m || 'GET').toUpperCase())

// ── Localized errors (server responses) ──────────────────────────────────────
export type Lang = 'en' | 'ar' | 'fr' | 'tr'

const BLOCKED_TEXT: Record<Lang, string> = {
  en: 'Not available during WABEK support access. Only the account owner can do this when signed in themselves.',
  ar: 'غير متاح أثناء وصول دعم WABEK. لا يمكن لغير صاحب الحساب القيام بذلك بعد تسجيل دخوله بنفسه.',
  fr: 'Indisponible pendant l’accès du support WABEK. Seul le titulaire du compte peut le faire, connecté lui-même.',
  tr: 'WABEK destek erişimi sırasında kullanılamaz. Bunu yalnızca hesap sahibi kendi oturumuyla yapabilir.',
}
const WEB_ONLY_TEXT: Record<Lang, string> = {
  en: 'WABEK support access works in the web dashboard only.',
  ar: 'وصول دعم WABEK يعمل في لوحة التحكم على الويب فقط.',
  fr: 'L’accès du support WABEK fonctionne uniquement dans le tableau de bord web.',
  tr: 'WABEK destek erişimi yalnızca web panelinde çalışır.',
}

/** The request language: the dashboard's `wabek_lang` cookie, then Accept-Language, then English. */
export function pickLang(cookieLang: unknown, acceptLanguage: unknown): Lang {
  const ok = (v: string): v is Lang => v === 'en' || v === 'ar' || v === 'fr' || v === 'tr'
  if (typeof cookieLang === 'string' && ok(cookieLang)) return cookieLang
  const first = String(acceptLanguage || '').split(',')[0].trim().slice(0, 2).toLowerCase()
  return ok(first) ? first : 'en'
}

export function blockedError(lang: Lang, rule: BlockRule) {
  return { error: BLOCKED_TEXT[lang], code: 'impersonation_blocked', group: rule.group }
}

export function webOnlyError(lang: Lang) {
  return { error: WEB_ONLY_TEXT[lang], code: 'impersonation_web_only' }
}
