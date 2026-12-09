// Resellers who bill their customers with their OWN Stripe account (own API
// keys), instead of Stripe Connect or platform billing. Server-side only.
//
// Stored on reseller_profiles (secrets encrypted with lib/secret-box.ts):
//   own_stripe_secret_key          sk_/rk_ key        (encrypted, write-only)
//   own_stripe_webhook_secret      whsec_ secret      (encrypted, write-only)
//   own_stripe_publishable_key     pk_ key            (not secret; only the last 4 are shown)
//   own_stripe_webhook_token       random public id of the webhook URL      (045)
//   own_stripe_verified_at         last successful live test of the key     (045)
//   own_stripe_account_id / _name / _country / _livemode  from the test     (045)
//   own_stripe_webhook_verified_at first correctly signed event received    (045)
//
// Own keys are ACTIVE (used for the reseller's customers' checkouts, ahead of
// Connect and platform billing) when: migration 045 is applied, the reseller's
// payment method is not 'platform', the secret key passed a live test, a
// webhook secret is saved, both decrypt, and the key is a live key (test keys
// are only accepted while the platform itself runs on Stripe test keys).
//
// Subscriptions billed this way are stored in `subscriptions` with
// stripe_subscription_id = 'rs:<resellerUserId>:<sub_id>' (namespaced: another
// Stripe account could reuse the same sub_ id, and platform code must not send
// it to the platform Stripe account).
import Stripe from 'stripe'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from './supabase'
import { decryptSecret, encryptSecret, isEncrypted } from './secret-box'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { appBaseUrl } from './email'

type DB = ReturnType<typeof supabaseAdmin>

export const STRIPE_API_VERSION = '2023-10-16' as const

export const SECRET_KEY_RE = /^(sk|rk)_(live|test)_[A-Za-z0-9]{10,255}$/
export const PUBLISHABLE_KEY_RE = /^pk_(live|test)_[A-Za-z0-9]{10,255}$/
export const WEBHOOK_SECRET_RE = /^whsec_[A-Za-z0-9+/=]{10,255}$/

/** Events the reseller selects on their Stripe webhook endpoint. */
export const OWN_STRIPE_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_succeeded',
  'invoice.payment_failed',
] as const

export const SECRET_FIELDS = ['own_stripe_secret_key', 'own_stripe_webhook_secret'] as const
type SecretField = typeof SECRET_FIELDS[number]

/** AAD binding an encrypted value to its reseller row and column. */
export const secretAad = (userId: string, field: SecretField) => `reseller_profiles:${userId}:${field}`

export function encryptResellerSecret(userId: string, field: SecretField, plain: string): string {
  return encryptSecret(plain, secretAad(userId, field))
}

export function decryptResellerSecret(userId: string, field: SecretField, stored: unknown): string | null {
  return decryptSecret(stored, secretAad(userId, field))
}

// ── Namespaced subscription ids ───────────────────────────────────────────────

const RS_PREFIX = 'rs:'

export function ownKeysSubscriptionId(resellerId: string, subId: string): string {
  return `${RS_PREFIX}${resellerId}:${subId}`
}

/** 'rs:<resellerId>:<sub_id>' → its parts; null for any other id (platform / Connect / Apple / null). */
export function parseOwnKeysSubscriptionId(id: unknown): { resellerId: string; subId: string } | null {
  if (typeof id !== 'string' || !id.startsWith(RS_PREFIX)) return null
  const rest = id.slice(RS_PREFIX.length)
  const i = rest.indexOf(':')
  if (i <= 0) return null
  const resellerId = rest.slice(0, i)
  const subId = rest.slice(i + 1)
  return resellerId && subId ? { resellerId, subId } : null
}

export function isOwnKeysSubscriptionId(id: unknown): boolean {
  return parseOwnKeysSubscriptionId(id) !== null
}

// ── Profile row ───────────────────────────────────────────────────────────────

export interface OwnStripeRow {
  user_id: string
  payment_method?: string | null
  is_approved?: boolean | null
  own_stripe_secret_key?: string | null
  own_stripe_publishable_key?: string | null
  own_stripe_webhook_secret?: string | null
  own_stripe_webhook_token?: string | null
  own_stripe_verified_at?: string | null
  own_stripe_account_id?: string | null
  own_stripe_account_name?: string | null
  own_stripe_account_country?: string | null
  own_stripe_livemode?: boolean | null
  own_stripe_webhook_verified_at?: string | null
}

const BASE_COLS = 'user_id, payment_method, is_approved, own_stripe_secret_key, own_stripe_publishable_key, own_stripe_webhook_secret'
export const OWN_STRIPE_045_COLS = 'own_stripe_webhook_token, own_stripe_verified_at, own_stripe_account_id, own_stripe_account_name, own_stripe_account_country, own_stripe_livemode, own_stripe_webhook_verified_at'

/**
 * The reseller's own-Stripe row. `migrated` false = migration 045 is not
 * applied (only the 007 columns exist; own keys can never be active).
 */
export async function loadOwnStripeRow(db: DB, by: { userId: string } | { token: string }): Promise<{ row: OwnStripeRow | null; migrated: boolean }> {
  const q = (cols: string) => {
    const base = db.from('reseller_profiles').select(cols)
    return ('userId' in by ? base.eq('user_id', by.userId) : base.eq('own_stripe_webhook_token', by.token)).maybeSingle()
  }
  const { data, error } = await q(`${BASE_COLS}, ${OWN_STRIPE_045_COLS}`)
  if (!error) return { row: (data as unknown as OwnStripeRow) || null, migrated: true }
  if (!isMissingDbObject(error)) throw new Error(`reseller_profiles lookup failed: ${error.message}`)
  warnMissingOnce('reseller_profiles.own_stripe_* (045)', error)
  if ('token' in by) return { row: null, migrated: false }
  const retry = await q(BASE_COLS)
  if (retry.error) throw new Error(`reseller_profiles lookup failed: ${retry.error.message}`)
  return { row: (retry.data as unknown as OwnStripeRow) || null, migrated: false }
}

/** Test keys are refused while the platform itself bills with live keys. */
export function platformAllowsTestKeys(): boolean {
  return !/^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY || '')
}

export const keyIsLive = (key: string) => /^(sk|rk|pk)_live_/.test(key)

export type OwnStripeStatus = 'not_set' | 'keys_saved' | 'active' | 'webhook_verified'
export type OwnStripeInactiveReason =
  | 'migration_required' | 'payment_method' | 'no_secret_key' | 'not_verified'
  | 'no_webhook_secret' | 'test_mode' | 'decrypt_failed'

export interface OwnStripeState {
  status: OwnStripeStatus
  active: boolean
  reason: OwnStripeInactiveReason | null
  has_secret_key: boolean
  has_webhook_secret: boolean
  has_publishable_key: boolean
  publishable_key_last4: string | null
  secret_key_mode: 'live' | 'test' | null
  account: { id: string | null; name: string | null; country: string | null; livemode: boolean | null } | null
  verified_at: string | null
  webhook_verified_at: string | null
  /** Whether stored secrets are still legacy plaintext (re-encrypted on the next save / test). */
  needs_reencrypt: boolean
}

/** Status of a reseller's own Stripe keys (no secret ever leaves this function). */
export function ownStripeState(row: OwnStripeRow | null, migrated: boolean): OwnStripeState {
  const secretStored = row?.own_stripe_secret_key || null
  const webhookStored = row?.own_stripe_webhook_secret || null
  const pk = row?.own_stripe_publishable_key || null
  const secret = row && secretStored ? decryptResellerSecret(row.user_id, 'own_stripe_secret_key', secretStored) : null
  const whsec = row && webhookStored ? decryptResellerSecret(row.user_id, 'own_stripe_webhook_secret', webhookStored) : null

  let reason: OwnStripeInactiveReason | null = null
  if (!migrated) reason = 'migration_required'
  else if (!secretStored) reason = 'no_secret_key'
  else if (!secret || (webhookStored && !whsec)) reason = 'decrypt_failed'
  else if (!row?.own_stripe_verified_at) reason = 'not_verified'
  else if (!whsec) reason = 'no_webhook_secret'
  else if (!keyIsLive(secret) && !platformAllowsTestKeys()) reason = 'test_mode'
  else if (!row?.payment_method || row.payment_method === 'platform') reason = 'payment_method'
  const active = reason === null

  const status: OwnStripeStatus = !secretStored && !webhookStored ? 'not_set'
    : !active ? 'keys_saved'
    : row?.own_stripe_webhook_verified_at ? 'webhook_verified'
    : 'active'

  return {
    status,
    active,
    reason,
    has_secret_key: !!secretStored,
    has_webhook_secret: !!webhookStored,
    has_publishable_key: !!pk,
    publishable_key_last4: pk ? pk.slice(-4) : null,
    secret_key_mode: secret ? (keyIsLive(secret) ? 'live' : 'test') : null,
    account: row?.own_stripe_account_id || row?.own_stripe_account_name ? {
      id: row.own_stripe_account_id || null,
      name: row.own_stripe_account_name || null,
      country: row.own_stripe_account_country || null,
      livemode: row.own_stripe_livemode ?? null,
    } : null,
    verified_at: row?.own_stripe_verified_at || null,
    webhook_verified_at: row?.own_stripe_webhook_verified_at || null,
    needs_reencrypt: (!!secretStored && !isEncrypted(secretStored)) || (!!webhookStored && !isEncrypted(webhookStored)),
  }
}

export function ownStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 1, timeout: 20000 })
}

/**
 * A Stripe client on the reseller's own account. `requireActive` false is for
 * managing subscriptions that already exist (portal / cancel / cron), which
 * only needs the key.
 */
export async function resellerOwnStripe(db: DB, resellerId: string, opts: { requireActive: boolean }): Promise<{ stripe: Stripe; row: OwnStripeRow; state: OwnStripeState } | null> {
  const { row, migrated } = await loadOwnStripeRow(db, { userId: resellerId })
  if (!row) return null
  const state = ownStripeState(row, migrated)
  if (opts.requireActive && !state.active) return null
  const secret = decryptResellerSecret(row.user_id, 'own_stripe_secret_key', row.own_stripe_secret_key)
  if (!secret) return null
  return { stripe: ownStripeClient(secret), row, state }
}

/** Public webhook URL the reseller adds in their Stripe dashboard. */
export function ownStripeWebhookUrl(token: string | null | undefined): string | null {
  return token ? `${appBaseUrl()}/api/reseller/stripe-webhook/${encodeURIComponent(token)}` : null
}

export const WEBHOOK_TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/

export function newWebhookToken(): string {
  return randomBytes(24).toString('base64url')
}

/**
 * Loggable summary of a Stripe error from a reseller's account: type / code /
 * param / status only — never the message (an authentication error message
 * quotes part of the key).
 */
export function stripeErrorSummary(e: unknown): string {
  const x = e as { type?: string; code?: string; param?: string; statusCode?: number }
  return [x?.type || 'Error', x?.code, x?.param && `param=${x.param}`, x?.statusCode && `status=${x.statusCode}`].filter(Boolean).join(' ')
}

// ── Live key test ─────────────────────────────────────────────────────────────

export type KeyTestResult =
  | { ok: true; account: { id: string | null; name: string | null; country: string | null; livemode: boolean } }
  | { ok: false; code: 'stripe_key_invalid' | 'stripe_key_permissions' | 'stripe_unreachable' }

/**
 * Calls Stripe with the key: balance.retrieve() proves the key works (any
 * secret key, and restricted keys with Balance read), accounts.retrieve()
 * adds the account name / country when the key may read it.
 */
export async function testStripeKey(secretKey: string, client: Stripe = ownStripeClient(secretKey)): Promise<KeyTestResult> {
  let livemode: boolean
  try {
    const balance = await client.balance.retrieve()
    livemode = !!balance.livemode
  } catch (e) {
    const type = (e as { type?: string })?.type
    if (type === 'StripeAuthenticationError') return { ok: false, code: 'stripe_key_invalid' }
    if (type === 'StripePermissionError') return { ok: false, code: 'stripe_key_permissions' }
    if (type === 'StripeConnectionError' || type === 'StripeAPIError' || type === 'StripeRateLimitError') return { ok: false, code: 'stripe_unreachable' }
    return { ok: false, code: 'stripe_key_invalid' }
  }
  let account: Stripe.Account | null = null
  try {
    account = await client.accounts.retrieve()
  } catch {
    // Restricted key without Account read: the key still works.
  }
  const name = account?.settings?.dashboard?.display_name || account?.business_profile?.name || account?.email || null
  return {
    ok: true,
    account: { id: account?.id || null, name: name ? String(name).slice(0, 200) : null, country: account?.country || null, livemode },
  }
}

// ── Customers on the reseller's account ───────────────────────────────────────

/**
 * The user's Stripe customer on the reseller's own account: the stored
 * mapping (reseller_customers, 045) when it still exists on that account,
 * else one found by metadata, else a new one. The mapping is (re)written.
 */
export async function ownKeysCustomer(stripe: Stripe, db: DB, p: { resellerId: string; userId: string; email: string }): Promise<string> {
  let mapped: string | null = null
  let tableOk = true
  const { data, error } = await db.from('reseller_customers').select('stripe_customer_id')
    .eq('reseller_id', p.resellerId).eq('user_id', p.userId).maybeSingle()
  if (error) {
    tableOk = false
    if (isMissingDbObject(error)) warnMissingOnce('reseller_customers (045)', error)
    else console.error('[reseller-stripe] customer mapping lookup failed:', error.message)
  } else {
    mapped = (data?.stripe_customer_id as string | undefined) || null
  }

  if (mapped) {
    try {
      const c = await stripe.customers.retrieve(mapped)
      if (!(c as { deleted?: boolean }).deleted) return mapped
    } catch (e) {
      // Another account / mode (keys changed) or deleted: find or create below.
      if ((e as { code?: string })?.code !== 'resource_missing') throw e
    }
  }

  let customerId: string | null = null
  if (p.email) {
    const list = await stripe.customers.list({ email: p.email, limit: 20 })
    customerId = list.data.find(c => c.metadata?.wabek_user_id === p.userId)?.id || null
  }
  if (!customerId) {
    const created = await stripe.customers.create({
      email: p.email || undefined,
      metadata: { wabek_user_id: p.userId, reseller_id: p.resellerId },
    })
    customerId = created.id
  }

  if (tableOk) await saveCustomerMapping(db, p.resellerId, p.userId, customerId)
  return customerId
}

export async function saveCustomerMapping(db: DB, resellerId: string, userId: string, customerId: string): Promise<void> {
  const { error } = await db.from('reseller_customers').upsert({
    reseller_id: resellerId,
    user_id: userId,
    stripe_customer_id: customerId,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'reseller_id,user_id' })
  if (error) {
    if (isMissingDbObject(error)) warnMissingOnce('reseller_customers (045)', error)
    else console.error('[reseller-stripe] customer mapping save failed:', error.message)
  }
}

// ── Live subscriptions on the reseller's own account ─────────────────────────

// ── Admin: how each reseller's customers are charged ─────────────────────────

export type ResellerPaymentMode = 'own_keys' | 'connect' | 'platform'
type ModeInfo = { mode: ResellerPaymentMode; own_stripe_status: OwnStripeStatus; own_stripe_reason: OwnStripeInactiveReason | null }

/**
 * Payment mode per reseller user id (same precedence as getResellerBilling in
 * lib/stripe.ts) plus the own-keys status, for the admin resellers list.
 */
export async function resellerPaymentModes(db: DB): Promise<Map<string, ModeInfo>> {
  const out = new Map<string, ModeInfo>()
  const cols = `${BASE_COLS}, stripe_connect_account_id`
  let migrated = true
  let { data, error } = await db.from('reseller_profiles').select(`${cols}, ${OWN_STRIPE_045_COLS}`)
  if (error && isMissingDbObject(error)) {
    migrated = false
    const retry = await db.from('reseller_profiles').select(cols)
    data = retry.data as typeof data
    error = retry.error
  }
  if (error) {
    console.error('[reseller-stripe] payment modes lookup failed:', error.message)
    return out
  }
  for (const r of (data || []) as unknown as (OwnStripeRow & { stripe_connect_account_id?: string | null })[]) {
    const state = ownStripeState(r, migrated)
    const mode: ResellerPaymentMode = state.active ? 'own_keys'
      : r.stripe_connect_account_id && r.payment_method !== 'platform' ? 'connect'
      : 'platform'
    out.set(r.user_id, { mode, own_stripe_status: state.status, own_stripe_reason: state.reason })
  }
  return out
}

/** Number of the reseller's customers with a live subscription billed with these keys. */
export async function countLiveOwnKeysSubscriptions(db: DB, resellerId: string): Promise<number> {
  const { count, error } = await db.from('subscriptions')
    .select('id', { count: 'exact', head: true })
    .like('stripe_subscription_id', `rs:${resellerId}:%`)
    .in('status', ['active', 'trialing', 'past_due'])
  if (error) {
    console.error('[reseller-stripe] live subscription count failed:', error.message)
    return 0
  }
  return count || 0
}

/** The live 'rs:<resellerId>:<sub_id>' subscriptions billed with the reseller's own keys. */
async function liveOwnKeysSubscriptionIds(db: DB, resellerId: string): Promise<string[]> {
  const { data, error } = await db.from('subscriptions')
    .select('stripe_subscription_id')
    .like('stripe_subscription_id', `rs:${resellerId}:%`)
    .in('status', ['active', 'trialing', 'past_due'])
    .limit(1000)
  if (error) throw new Error(`live subscriptions lookup failed: ${error.message}`)
  return (data || [])
    .map(r => parseOwnKeysSubscriptionId(r.stripe_subscription_id))
    .filter((x): x is { resellerId: string; subId: string } => !!x && x.resellerId === resellerId)
    .map(x => x.subId)
}

/**
 * Whether `stripe` (a candidate new key) reaches the account that holds the
 * reseller's live subscriptions: it can read one of them. Throws on network
 * errors; false when Stripe says the subscription does not exist there.
 */
export async function ownKeySeesLiveSubscriptions(db: DB, resellerId: string, stripe: Stripe): Promise<boolean> {
  const ids = await liveOwnKeysSubscriptionIds(db, resellerId)
  if (!ids.length) return true
  try {
    await stripe.subscriptions.retrieve(ids[0])
    return true
  } catch (e) {
    if ((e as { code?: string })?.code === 'resource_missing') return false
    throw e
  }
}

/**
 * Before the reseller's keys are removed: sets every live subscription on
 * their account to cancel at the end of the paid period (customers are not
 * billed again). Already cancelled / missing ones count as done.
 */
export async function cancelOwnKeysSubscriptionsAtPeriodEnd(db: DB, resellerId: string, stripe: Stripe): Promise<{ cancelled: number; failed: number }> {
  let ids: string[]
  try {
    ids = await liveOwnKeysSubscriptionIds(db, resellerId)
  } catch (e) {
    console.error('[reseller-stripe] cancel-at-period-end lookup failed:', (e as Error).message)
    return { cancelled: 0, failed: 1 }
  }
  let cancelled = 0
  let failed = 0
  for (const id of ids) {
    try {
      await stripe.subscriptions.update(id, { cancel_at_period_end: true })
      cancelled++
    } catch (e) {
      const code = (e as { code?: string })?.code
      if (code === 'resource_missing') { cancelled++; continue }
      // A subscription that is already canceled cannot be updated: done.
      const msg = String((e as { message?: string })?.message || '')
      if ((e as { type?: string })?.type === 'StripeInvalidRequestError' && /cancel/i.test(msg)) { cancelled++; continue }
      console.error(`[reseller-stripe] cancel at period end of ${id} for reseller ${resellerId} failed:`, stripeErrorSummary(e))
      failed++
    }
  }
  return { cancelled, failed }
}
