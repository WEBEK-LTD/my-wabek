// Server-side store for the third-party connectors: connections (encrypted
// credentials), the raw sync store, the activity log, plan gating and the
// ConnectorContext a provider module runs with. Server-only.
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '../supabase'
import { platformKeys } from '../platform-keys'
import { getUserPlanOrThrow } from '../middleware'
import { decryptSecret, encryptSecret } from '../secret-box'
import { assertPublicUrl } from '../security'
import { isMissingDbObject } from '../db-compat'
import { CATEGORY_FEATURE, getProvider, type PlanFeature, type ProviderDef } from './registry'
import type { ConnectorCategory, ConnectorContext, HttpClient, ProviderId } from './types'
import { ConnectorError } from './types'
import { fetchHttp } from './util'
import { OAUTH_SPECS } from './providers'
import { retryWithNewToken } from './providers/_oauth'
import { newContact } from '../outgoing-webhooks'
import { insertCodedNotification } from '../notification-codes'
import type { ContactSource } from '../crm/core'

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Db = ReturnType<typeof supabaseAdmin>

export interface ConnectionRow {
  id: string
  user_id: string
  provider: ProviderId
  category: ConnectorCategory
  status: 'pending' | 'connected' | 'error' | 'disconnected'
  display_name: string | null
  external_account_id: string | null
  credentials: Record<string, string>
  settings: Record<string, any>
  webhook_token: string
  import_only: boolean
  sync_cursor: Record<string, any>
  last_sync_at: string | null
  last_webhook_at: string | null
  last_error: string | null
  last_error_at: string | null
  created_at: string
  updated_at: string
}

// ── Plan gating ─────────────────────────────────────────────────────────────
export interface IntegrationGate {
  features: Record<PlanFeature, boolean>
  maxConnections: number // -1 = unlimited
  usedConnections: number
}

const FEATURES: PlanFeature[] = [
  'allow_contact_import', 'allow_store_connectors', 'allow_shipping_connectors',
  'allow_accounting_connectors', 'allow_einvoicing', 'allow_crm_connectors',
]

/** The plan's connector features for `userId` (the account owner). Fails closed. */
export async function integrationGate(userId: string, db: Db = supabaseAdmin()): Promise<IntegrationGate> {
  const plan = await getUserPlanOrThrow(userId)
  const features = Object.fromEntries(FEATURES.map(f => [f, plan ? plan[f] === true : false])) as Record<PlanFeature, boolean>
  const raw = plan ? parseInt(String(plan.max_integration_connections ?? '0'), 10) : 0
  const maxConnections = Number.isFinite(raw) ? raw : 0
  const { count, error } = await db.from('integration_connections').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).neq('status', 'disconnected')
  if (error && !isMissingDbObject(error)) throw error
  return { features, maxConnections, usedConnections: count || 0 }
}

export function categoryAllowed(gate: IntegrationGate, category: ConnectorCategory): boolean {
  return gate.features[CATEGORY_FEATURE[category]] === true
}

export function canAddConnection(gate: IntegrationGate): boolean {
  return gate.maxConnections < 0 || gate.usedConnections < gate.maxConnections
}

/** Standard 403 body for a plan block. */
export function planError(feature: PlanFeature | 'max_integration_connections', limit?: number) {
  return {
    error: feature === 'max_integration_connections'
      ? `Your plan allows ${limit ?? 0} connected integrations. Upgrade your plan to add more.`
      : 'Your plan does not include this integration. Upgrade your plan to use it.',
    code: 'plan_limit',
    feature,
    upgrade_required: true,
    ...(limit !== undefined ? { limit } : {}),
  }
}

// ── Credentials ─────────────────────────────────────────────────────────────
const aad = (connectionId: string, key: string) => `integration_connections:${connectionId}:credentials:${key}`

export function encryptCredentials(connectionId: string, plain: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(plain)) if (v !== undefined && v !== null && v !== '') out[k] = encryptSecret(String(v), aad(connectionId, k))
  return out
}

export function decryptCredentials(row: Pick<ConnectionRow, 'id' | 'credentials'>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(row.credentials || {})) {
    const d = decryptSecret(v, aad(row.id, k))
    if (d !== null) out[k] = d
  }
  return out
}

export const newWebhookToken = () => randomBytes(24).toString('base64url')

/** What the dashboard may see of a connection (never credentials). */
export function publicConnection(row: ConnectionRow) {
  const def = getProvider(row.provider)
  return {
    id: row.id,
    provider: row.provider,
    category: row.category,
    status: row.status,
    display_name: row.display_name,
    external_account_id: row.external_account_id,
    settings: row.settings || {},
    import_only: row.import_only,
    has_credentials: Object.keys(row.credentials || {}),
    last_sync_at: row.last_sync_at,
    last_webhook_at: row.last_webhook_at,
    last_error: row.last_error,
    last_error_at: row.last_error_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    webhooks: def?.webhooks || 'none',
  }
}

// ── OAuth app (platform keys: /admin/platform-keys, else env) ───────────────
export async function oauthClientFor(def: ProviderDef): Promise<{ clientId: string; clientSecret: string } | null> {
  if (def.auth !== 'oauth' || !def.oauthEnv) return null
  const [idVar, secretVar] = def.oauthEnv
  const k = await platformKeys([idVar, secretVar])
  const clientId = k[idVar]
  const clientSecret = k[secretVar]
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

/** Platform values a provider may need at runtime (webhook secrets; platform keys, else env). */
async function platformValues(provider: ProviderId): Promise<Record<string, string>> {
  const names: Partial<Record<ProviderId, string[]>> = {
    salla: ['SALLA_WEBHOOK_SECRET'],
    zid: ['ZID_WEBHOOK_SECRET'],
    bosta: ['BOSTA_WEBHOOK_SECRET'],
  }
  const out: Record<string, string> = {}
  const list = names[provider] || []
  const k = list.length ? await platformKeys(list) : {} as Record<string, string>
  for (const n of list) if (k[n]) out[n] = k[n]
  return out
}

/**
 * HTTP client for a connection. Odoo runs on a URL the user typed, so its
 * requests must target a public host (SSRF guard).
 */
function httpFor(def: ProviderDef): HttpClient {
  if (def.id !== 'odoo') return fetchHttp
  return (async (req) => {
    await assertPublicUrl(req.url).catch(() => { throw new ConnectorError('invalid_url', 'The Odoo URL must be a public https address') })
    return fetchHttp(req)
  }) as HttpClient
}

const countryCache = new Map<string, { at: number; code: string }>()
/** Calling code for numbers the provider sends without one (looked up at most every 10 minutes). */
async function countryCodeOf(db: Db, userId: string): Promise<string> {
  const hit = countryCache.get(userId)
  if (hit && Date.now() - hit.at < 600_000) return hit.code
  const { accountCountryCode } = await import('../country-code')
  const code = await accountCountryCode(db, userId).catch(() => '')
  if (countryCache.size > 500) countryCache.clear()
  countryCache.set(userId, { at: Date.now(), code })
  return code
}
/** Providers whose numbers have no fixed country. */
const ANY_COUNTRY: ProviderId[] = ['shopify', 'odoo', 'zoho_crm', 'qoyod', 'daftra', 'xero', 'quickbooks']

/** Build the runtime context for a stored connection; refreshed tokens are persisted. */
export async function contextFor(row: ConnectionRow, db: Db = supabaseAdmin()): Promise<ConnectorContext> {
  const def = getProvider(row.provider)
  if (!def) throw new ConnectorError('unknown_provider', 'Unknown provider')
  const spec = OAUTH_SPECS[def.id]
  const http = httpFor(def)
  const ctx: ConnectorContext = {
    credentials: decryptCredentials(row),
    settings: {
      ...(row.settings || {}), ...(row.settings?.advanced || {}),
      webhook_token: row.webhook_token,
      webhook_url: `${(process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/+$/, '')}/api/integrations/hooks/${row.provider}/${row.webhook_token}`,
    },
    http: spec ? retryWithNewToken(http, () => ctx, spec) : http,
    oauthClient: (await oauthClientFor(def)) || undefined,
    platform: await platformValues(row.provider),
    countryCode: ANY_COUNTRY.includes(def.id) ? (await countryCodeOf(db, row.user_id)) || undefined : undefined,
    onCredentials: async (next) => {
      const enc = encryptCredentials(row.id, next)
      row.credentials = enc
      await db.from('integration_connections').update({ credentials: enc, updated_at: new Date().toISOString() }).eq('id', row.id)
    },
    storedCredentials: async () => {
      const { data } = await db.from('integration_connections').select('id, credentials').eq('id', row.id).maybeSingle()
      return data ? decryptCredentials(data as ConnectionRow) : {}
    },
  }
  return ctx
}

// ── Rows ────────────────────────────────────────────────────────────────────
export async function getConnection(userId: string, id: string, db: Db = supabaseAdmin()): Promise<ConnectionRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data, error } = await db.from('integration_connections').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
  if (error) throw error
  return (data as ConnectionRow) || null
}

export async function listConnections(userId: string, db: Db = supabaseAdmin()): Promise<ConnectionRow[]> {
  const { data, error } = await db.from('integration_connections').select('*').eq('user_id', userId)
    .neq('status', 'disconnected').order('created_at', { ascending: true })
  if (error) throw error
  return (data || []) as ConnectionRow[]
}

/**
 * Notes a failed request on the connection. Only refused keys stop it ("needs
 * attention", the account is told once); the job tries again every hour.
 */
export async function markError(db: Db, row: Pick<ConnectionRow, 'id' | 'user_id' | 'provider' | 'display_name'>, err: unknown) {
  const now = new Date().toISOString()
  await db.from('integration_connections').update({ last_error: errorText(err), last_error_at: now, updated_at: now }).eq('id', row.id)
  if (errorCode(err) !== 'auth_failed') return
  const { data: stopped } = await db.from('integration_connections').update({ status: 'error' }).eq('id', row.id).eq('status', 'connected').select('id')
  if (stopped?.length) {
    const name = row.display_name || getProvider(row.provider)?.name || row.provider
    await insertCodedNotification({
      userId: row.user_id, type: 'warning', code: 'connector_refused', params: { name }, link: `/dashboard/crm/connectors/${row.id}`,
      title: `${name} needs attention`, body: `${name} refused WABEK's keys. WABEK tries again every hour. If the keys were changed, connect again.`,
    })
  }
}

/** The provider accepted the keys (again). */
export async function markWorking(db: Db, row: ConnectionRow) {
  const { error } = await db.from('integration_connections').update({ status: 'connected', last_error: null, last_error_at: null })
    .eq('id', row.id).in('status', ['connected', 'error'])
  if (error) throw error
  row.status = 'connected'
  row.last_error = null
}

export function errorText(err: unknown): string {
  if (err instanceof ConnectorError) {
    const d = typeof err.detail === 'string' && err.detail ? ` — ${err.detail}` : ''
    return `${err.message}${d}`.slice(0, 500)
  }
  return String((err as Error)?.message || err || 'Unknown error').slice(0, 500)
}

export function errorCode(err: unknown): string {
  return err instanceof ConnectorError ? err.code : 'provider_error'
}

export async function logEvent(db: Db, e: {
  userId: string; connectionId?: string | null; direction: 'in' | 'out' | 'sync' | 'notify'
  event: string; status?: 'ok' | 'error' | 'skipped'; externalId?: string | null; detail?: string | null; dedupeKey?: string | null
}): Promise<boolean> {
  const { error } = await db.from('integration_events').insert({
    user_id: e.userId, connection_id: e.connectionId || null, direction: e.direction, event: e.event.slice(0, 80),
    status: e.status || 'ok', external_id: e.externalId ? String(e.externalId).slice(0, 200) : null,
    detail: e.detail ? String(e.detail).slice(0, 1000) : null, dedupe_key: e.dedupeKey || null,
  })
  if (error && error.code === '23505') return false // dedupe key already used
  if (error) console.warn('[integrations] event log failed:', error.message)
  return true
}

/** What was claimed with `key` did not happen: its line in the activity says why, and it may be tried again. */
export async function failClaim(db: Db, key: string, reason: string, retry?: { at: string; recordId: string }) {
  await db.from('integration_events').update({
    dedupe_key: null, status: 'error', detail: reason.slice(0, 1000), ...(retry ? { retry_at: retry.at, record_id: retry.recordId } : {}),
  }).eq('dedupe_key', key)
}

/** The claimed step is done. */
export async function finishClaim(db: Db, key: string, done: { externalId?: string; detail?: string }) {
  await db.from('integration_events').update({ status: 'ok', ...(done.externalId ? { external_id: done.externalId.slice(0, 200) } : {}), ...(done.detail ? { detail: done.detail.slice(0, 1000) } : {}) }).eq('dedupe_key', key)
}

export async function upsertRecord(db: Db, row: ConnectionRow, kind: 'order' | 'customer' | 'cart' | 'product' | 'invoice' | 'deal' | 'contact', externalId: string, data: unknown, extra: { stage?: string | null; phone?: string | null; contactId?: string | null; localRef?: string | null } = {}) {
  const { data: rec, error } = await db.from('integration_records').upsert({
    user_id: row.user_id, connection_id: row.id, kind, external_id: externalId, data,
    stage: extra.stage ?? null, phone: extra.phone || null,
    ...(extra.contactId ? { contact_id: extra.contactId } : {}),
    ...(extra.localRef ? { local_ref: extra.localRef } : {}),
    synced_at: new Date().toISOString(),
  }, { onConflict: 'connection_id,kind,external_id' }).select('id, stage, local_ref, data').single()
  if (error) throw error
  return rec as { id: string; stage: string | null; local_ref: string | null; data: any }
}

/**
 * Create or update the WABEK contact for a customer (by phone). Respects the
 * plan's contact limit for new contacts; existing ones get name/email/tags
 * filled in (never overwritten with blanks).
 */
export async function upsertContactFromCustomer(db: Db, userId: string, c: { phone: string; name?: string; email?: string; tags?: string[] }, opts: { tag?: string; checkLimit?: () => Promise<boolean>; bulk?: boolean; source?: ContactSource; sourceDetail?: Record<string, string> } = {}): Promise<string | null> {
  const phone = String(c.phone || '').replace(/\D/g, '')
  if (phone.length < 8) return null
  const { data: existing } = await db.from('contacts').select('id, name, email, tags').eq('user_id', userId).eq('phone', phone).maybeSingle()
  const tags = Array.from(new Set([...(existing?.tags || []), ...(c.tags || []), ...(opts.tag ? [opts.tag] : [])])).slice(0, 50)
  if (existing) {
    const patch: Record<string, unknown> = {}
    if (!existing.name && c.name) patch.name = c.name.slice(0, 200)
    if (!existing.email && c.email) patch.email = c.email.slice(0, 200)
    if (tags.length !== (existing.tags || []).length) patch.tags = tags
    if (Object.keys(patch).length) await db.from('contacts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', existing.id)
    return existing.id
  }
  if (opts.checkLimit && !(await opts.checkLimit())) return null
  const { data, error } = await db.from('contacts').insert({
    user_id: userId, phone, name: c.name?.slice(0, 200) || null, email: c.email?.slice(0, 200) || null, tags,
    ...(opts.source ? { source: opts.source, source_detail: opts.sourceDetail || null } : {}),
  }).select('id').single()
  if (error) {
    if (error.code === '23505') {
      const { data: again } = await db.from('contacts').select('id').eq('user_id', userId).eq('phone', phone).maybeSingle()
      return again?.id || null
    }
    throw error
  }
  await newContact(userId, { id: data.id, phone, name: c.name, email: c.email, tags }, opts.tag || 'form', { bulk: opts.bulk })
  return data.id
}
