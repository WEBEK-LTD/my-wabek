// Add-ons marketplace (roadmap #126) — database / Stripe / partner webhook side.
//
// Partners (approved resellers) publish apps with a manifest; an admin reviews
// them with a sandbox checklist; accounts install / uninstall them.
//
// Install (free app):   install row 'active' → scoped API key on the account
//   (permissions = the app's scopes) → the key is kept ONLY encrypted in
//   pending_key_enc → a one-time install token (sha256 stored, 10 min) is sent
//   to the partner's webhook in a signed `app.installed` event → the partner
//   exchanges it once at POST /api/v1/marketplace/token for the key.
//   If the partner's webhook does not answer 2xx a free install is rolled back. An
//   install that stays without its key (paid app, or the token was never exchanged)
//   is offered again by the hourly job (reconnectInstalls) and by "Reconnect".
// Install (paid app):   install row 'pending_payment' + a Stripe Checkout
//   (mode 'payment', metadata.kind = 'marketplace') on the platform account;
//   the webhook calls completePaidInstall → same steps as above, plus a
//   marketplace_revenue row (platform share = app.revenue_share_pct).
// Template packs apply their payload (quick replies) to the account directly.
import type { NextApiResponse } from 'next'
import type Stripe from 'stripe'
import { v4 as uuidv4 } from 'uuid'
import { supabaseAdmin } from '@/lib/supabase'
import { generateApiKey } from '@/lib/auth'
import { safeFetch } from '@/lib/security'
import { encryptSecret, decryptSecret } from '@/lib/secret-box'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { appBaseUrl } from '@/lib/email'
import { recordAudit, recordConsent } from '../adapters'
import { forgetSuspendedApps } from './suspended'
import { getPgPlan, underLimit } from '../plan'
import {
  aggregateRatings, checklistComplete, checklistFor, consentMatches, revenueSplit, sanitizeChecklist, validateManifest,
  type ManifestError, type MktManifest, type ReviewItem,
} from './core'
import { INSTALL_TOKEN_TTL_MS, SIGNATURE_HEADER, generateInstallToken, generateWebhookSecret, hashToken, looksLikeInstallToken, signPayload } from './crypto'
import { checkPlanLimit } from '@/lib/middleware'
import { invalidateWebhookCache } from '@/lib/outgoing-webhooks'

export type DB = ReturnType<typeof supabaseAdmin>

export class MktError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message) }
}

export function sendMktError(res: NextApiResponse, e: unknown) {
  if (e instanceof MktError) return res.status(e.status).json({ error: e.message, code: e.code, ...e.extra })
  const err = e as { code?: string; message?: string }
  if (err && isMissingDbObject(err)) {
    warnMissingOnce('marketplace tables (291)', err)
    return res.status(503).json({ error: 'This feature is being set up. Please try again later.', code: 'not_migrated' })
  }
  console.error('[marketplace] error:', err?.message || e)
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' })
}

function check<T>(r: { data: T; error: { message?: string; code?: string } | null }): T {
  if (r.error) throw r.error
  return r.data
}

// ── Rows ─────────────────────────────────────────────────────────────────────
export interface AppRow {
  id: string; partner_id: string; slug: string; kind: MktManifest['kind']; category: string; name: string
  manifest: MktManifest; scopes: string[]; pricing_model: 'free' | 'one_time'; price: number; currency: string
  install_webhook_url: string | null; webhook_secret: string | null; status: 'draft' | 'in_review' | 'approved' | 'rejected' | 'suspended'
  review_checklist: Record<string, boolean>; review_note: string | null; sandbox_result: SandboxResult | null
  reviewed_by: string | null; reviewed_at: string | null; submitted_at: string | null; revenue_share_pct: number
  rating_avg: number; rating_count: number; installs_count: number; created_at: string; updated_at: string
}
export interface InstallRow {
  id: string; app_id: string; user_id: string; installed_by: string | null; api_key_id: string | null; granted_scopes: string[]
  status: 'pending_payment' | 'active' | 'uninstalled'; install_token_hash: string | null; install_token_expires_at: string | null
  pending_key_enc: string | null; token_exchanged_at: string | null; webhook_status: number | null; payment_ref: string | null
  installed_at: string; uninstalled_at: string | null; connect_tries: number; connect_tried_at: string | null
}
export interface SandboxResult { ok: boolean; status: number | null; latency_ms: number; error?: string; at: string }

const PUBLIC_APP_COLS = 'id, partner_id, slug, kind, category, name, manifest, scopes, pricing_model, price, currency, status, rating_avg, rating_count, installs_count, updated_at'

/** What an account sees of an app (no secrets, no review data). */
export function publicApp(a: Pick<AppRow, 'id' | 'slug' | 'kind' | 'category' | 'name' | 'manifest' | 'scopes' | 'pricing_model' | 'price' | 'currency' | 'rating_avg' | 'rating_count' | 'installs_count' | 'updated_at'>, partnerName?: string | null) {
  const m = a.manifest || ({} as MktManifest)
  return {
    id: a.id, slug: a.slug, kind: a.kind, category: a.category, name: a.name,
    tagline: m.tagline || {}, description: m.description || {}, icon_url: m.icon_url || null,
    website_url: m.website_url || null, privacy_url: m.privacy_url || null, support_email: m.support_email || null,
    version: m.version || '1.0.0', scopes: a.scopes || [], pricing_model: a.pricing_model, price: Number(a.price) || 0, currency: a.currency,
    template_count: m.template?.quick_replies?.length || 0,
    rating_avg: Number(a.rating_avg) || 0, rating_count: a.rating_count || 0, installs_count: a.installs_count || 0,
    partner_name: partnerName || null, updated_at: a.updated_at,
  }
}

async function partnerNames(db: DB, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const uniq = Array.from(new Set(ids.filter(Boolean)))
  if (!uniq.length) return out
  const [{ data: wl }, { data: users }] = await Promise.all([
    db.from('white_label_settings').select('user_id, brand_name').in('user_id', uniq),
    db.from('users').select('id, name').in('id', uniq),
  ])
  for (const u of users || []) out.set(u.id as string, String(u.name || ''))
  for (const w of wl || []) if (w.brand_name) out.set(w.user_id as string, String(w.brand_name))
  return out
}

// ── Accounts: browse / install / uninstall / rate ────────────────────────────
export async function listApprovedApps(db: DB, opts: { q?: string; category?: string }) {
  let q = db.from('marketplace_apps').select(PUBLIC_APP_COLS).eq('status', 'approved')
  if (opts.category) q = q.eq('category', opts.category)
  const apps = check(await q.order('installs_count', { ascending: false }).order('updated_at', { ascending: false }).limit(200)) as unknown as AppRow[]
  const needle = (opts.q || '').trim().toLowerCase()
  const filtered = needle
    ? apps.filter(a => [a.name, ...Object.values(a.manifest?.tagline || {}), ...Object.values(a.manifest?.description || {})].some(s => String(s || '').toLowerCase().includes(needle)))
    : apps
  const names = await partnerNames(db, filtered.map(a => a.partner_id))
  return filtered.map(a => publicApp(a, names.get(a.partner_id)))
}

export async function listAccountInstalls(db: DB, userId: string) {
  const rows = check(await db.from('marketplace_installs')
    .select('id, app_id, status, granted_scopes, installed_at, uninstalled_at, webhook_status, token_exchanged_at')
    .eq('user_id', userId).neq('status', 'uninstalled').order('installed_at', { ascending: false })) as InstallRow[]
  const { data: mine } = await db.from('marketplace_reviews').select('app_id, rating, comment').eq('user_id', userId)
  const appIds = Array.from(new Set([...rows.map(r => r.app_id), ...(mine || []).map(r => r.app_id as string)]))
  const apps = appIds.length ? check(await db.from('marketplace_apps').select(PUBLIC_APP_COLS).in('id', appIds)) as unknown as AppRow[] : []
  const names = await partnerNames(db, apps.map(a => a.partner_id))
  const byId = new Map(apps.map(a => [a.id, a]))
  // Apps this account ever installed (rating is allowed for them).
  const ever = await everInstalled(db, userId)
  return {
    installs: rows.filter(r => byId.has(r.app_id)).map(r => ({
      id: r.id, status: r.status, granted_scopes: r.granted_scopes, installed_at: r.installed_at,
      connected: !!r.token_exchanged_at, webhook_status: r.webhook_status,
      suspended: byId.get(r.app_id)!.status === 'suspended',
      app: publicApp(byId.get(r.app_id)!, names.get(byId.get(r.app_id)!.partner_id)),
    })),
    reviews: (mine || []).map(r => ({ app_id: r.app_id as string, rating: r.rating as number, comment: (r.comment as string | null) || null })),
    installed_app_ids: Array.from(new Set(ever.map(r => r.app_id))),
  }
}

/** Installs (also removed ones) that really were installed: a checkout that was never paid is not one. */
async function everInstalled(db: DB, userId: string, appId?: string): Promise<{ id: string; app_id: string }[]> {
  let q = db.from('marketplace_installs').select('id, app_id, status, payment_ref').eq('user_id', userId).neq('status', 'pending_payment')
  if (appId) q = q.eq('app_id', appId)
  const rows = check(await q.order('installed_at', { ascending: false }).limit(1000)) as Pick<InstallRow, 'id' | 'app_id' | 'status' | 'payment_ref'>[]
  if (!rows.some(r => r.status === 'uninstalled' && r.payment_ref)) return rows
  const paid = new Set((check(await db.from('marketplace_revenue').select('payment_ref').eq('user_id', userId).limit(1000)) as { payment_ref: string }[]).map(r => r.payment_ref))
  return rows.filter(r => r.status !== 'uninstalled' || !r.payment_ref || paid.has(r.payment_ref))
}

async function loadApp(db: DB, appId: string): Promise<AppRow> {
  if (!/^[0-9a-f-]{36}$/i.test(appId)) throw new MktError(404, 'app_not_found', 'App not found')
  const app = check(await db.from('marketplace_apps').select('*').eq('id', appId).maybeSingle()) as AppRow | null
  if (!app) throw new MktError(404, 'app_not_found', 'App not found')
  return app
}

async function countActiveInstalls(db: DB, userId: string): Promise<number> {
  const r = await db.from('marketplace_installs').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'active')
  if (r.error) throw r.error
  return r.count || 0
}

async function refreshInstallCount(db: DB, appId: string) {
  const r = await db.from('marketplace_installs').select('id', { count: 'exact', head: true }).eq('app_id', appId).eq('status', 'active')
  if (!r.error) await db.from('marketplace_apps').update({ installs_count: r.count || 0 }).eq('id', appId)
}

function webhookSecretOf(app: AppRow): string | null {
  return decryptSecret(app.webhook_secret, `mktapp:${app.id}`)
}

/** POSTs a signed event to the app's install webhook. Never throws. */
export async function sendPartnerEvent(app: AppRow, event: string, data: Record<string, unknown>): Promise<{ ok: boolean; status: number | null; latency_ms: number; error?: string }> {
  const started = Date.now()
  if (!app.install_webhook_url) return { ok: false, status: null, latency_ms: 0, error: 'no_webhook' }
  const secret = webhookSecretOf(app)
  if (!secret) return { ok: false, status: null, latency_ms: 0, error: 'no_secret' }
  const body = JSON.stringify({ id: `evt_${uuidv4().replace(/-/g, '')}`, event, created: Math.floor(started / 1000), app: { id: app.id, slug: app.slug }, data })
  const ts = Math.floor(Date.now() / 1000)
  try {
    const r = await safeFetch(app.install_webhook_url, {
      method: 'POST', httpsOnly: true, timeoutMs: 8000, maxBytes: 64 * 1024, maxRedirects: 0,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'WABEK-Marketplace/1.0', 'X-WABEK-Event': event, [SIGNATURE_HEADER]: signPayload(secret, body, ts) },
      body,
    })
    return { ok: r.status >= 200 && r.status < 300, status: r.status, latency_ms: Date.now() - started }
  } catch (e) {
    return { ok: false, status: null, latency_ms: Date.now() - started, error: String((e as Error)?.message || 'request_failed').slice(0, 200) }
  }
}

export interface InstallCtx { userId: string; actorId: string }

/**
 * Starts an install. Free apps are installed right away; paid apps return a
 * Stripe Checkout URL and are activated by completePaidInstall.
 */
export async function installApp(db: DB, ctx: InstallCtx, appId: string, consentedScopes: unknown, returnUrl: string): Promise<{ install_id: string; status: 'active' | 'pending_payment'; checkout_url?: string }> {
  const app = await loadApp(db, appId)
  if (app.status !== 'approved') throw new MktError(404, 'app_not_found', 'App not found')
  if (app.partner_id === ctx.userId && app.pricing_model !== 'free') throw new MktError(400, 'own_app', 'You cannot buy your own app')
  if (!consentMatches(app.scopes || [], consentedScopes)) throw new MktError(400, 'consent_mismatch', 'Please review and accept the permissions this app asks for')

  const plan = await getPgPlan(ctx.userId)
  if (!plan.features.allow_marketplace) throw new MktError(403, 'plan_feature', 'Your plan does not include the apps marketplace', { feature: 'allow_marketplace', upgrade_required: true })
  const live = await countActiveInstalls(db, ctx.userId)
  if (!underLimit(plan.limits.max_marketplace_installs, live)) {
    throw new MktError(403, 'plan_limit', 'You reached the number of apps your plan allows', { limit: plan.limits.max_marketplace_installs, upgrade_required: true })
  }

  // A template pack brings its own quick replies: checked here, before anything is paid.
  const packReplies = app.kind === 'template' ? app.manifest?.template?.quick_replies?.length || 0 : 0
  if (packReplies) {
    const room = await checkPlanLimit(ctx.userId, 'quick_replies')
    if (room.failed) throw new Error('quick reply count unavailable')
    if (!room.allowed || (room.limit >= 0 && room.current + packReplies > room.limit)) {
      throw new MktError(403, 'quick_reply_limit', `This app adds ${packReplies} quick replies, more than your plan has room for`, { limit: room.limit, upgrade_required: true })
    }
  }

  const existing = check(await db.from('marketplace_installs').select('*').eq('app_id', app.id).eq('user_id', ctx.userId).neq('status', 'uninstalled').maybeSingle()) as InstallRow | null
  if (existing?.status === 'active') throw new MktError(409, 'already_installed', 'This app is already installed')

  if (app.pricing_model === 'one_time') {
    // An earlier checkout of this app must not stay payable next to a new one.
    if (existing && (await closeCheckout(db, existing)) === 'paid') return { install_id: existing.id, status: 'active' }
    // Paid for before (removed since, or the payment arrived late): it is theirs, no second charge.
    const paidRef = (check(await db.from('marketplace_revenue').select('payment_ref').eq('app_id', app.id).eq('user_id', ctx.userId)
      .neq('status', 'refunded').order('created_at', { ascending: false }).limit(1)) as { payment_ref: string }[])[0]?.payment_ref
    if (paidRef) {
      const row = { installed_by: ctx.actorId, granted_scopes: app.scopes, status: 'active', payment_ref: paidRef, installed_at: new Date().toISOString() }
      const again = existing
        ? await db.from('marketplace_installs').update(row).eq('id', existing.id).select('*').single()
        : await db.from('marketplace_installs').insert({ app_id: app.id, user_id: ctx.userId, ...row }).select('*').single()
      if (again.error?.code === '23505') throw new MktError(409, 'already_installed', 'This app is already installed')
      const install = check(again) as InstallRow
      await activateInstall(db, app, install, { rollbackOnWebhookFailure: false })
      await noteInstalled(ctx, app)
      return { install_id: install.id, status: 'active' }
    }
    if (!process.env.STRIPE_SECRET_KEY) throw new MktError(503, 'payments_unavailable', 'Paid apps are not available yet')
    let installId = existing?.id
    if (!installId) {
      const ins = await db.from('marketplace_installs').insert({ app_id: app.id, user_id: ctx.userId, installed_by: ctx.actorId, granted_scopes: app.scopes, status: 'pending_payment' }).select('id').single()
      if (ins.error?.code === '23505') throw new MktError(409, 'already_installed', 'This app is already installed')
      installId = (check(ins) as { id: string }).id
    } else {
      check(await db.from('marketplace_installs').update({ installed_by: ctx.actorId, granted_scopes: app.scopes }).eq('id', installId))
    }
    const url = await createInstallCheckout(db, app, ctx.userId, installId, returnUrl)
    await recordConsent({ accountId: ctx.userId, actorId: ctx.actorId, purpose: 'marketplace_install', scopes: app.scopes, subject: { type: 'marketplace_app', id: app.id, name: app.name }, granted: true })
    return { install_id: installId, status: 'pending_payment', checkout_url: url }
  }

  const ins = await db.from('marketplace_installs').insert({ app_id: app.id, user_id: ctx.userId, installed_by: ctx.actorId, granted_scopes: app.scopes, status: 'active' }).select('*').single()
  if (ins.error?.code === '23505') throw new MktError(409, 'already_installed', 'This app is already installed')
  const install = check(ins) as InstallRow
  try {
    await activateInstall(db, app, install, { rollbackOnWebhookFailure: true })
  } catch (e) {
    await db.from('marketplace_installs').update({ status: 'uninstalled', uninstalled_at: new Date().toISOString(), pending_key_enc: null, install_token_hash: null }).eq('id', install.id)
    throw e
  }
  await noteInstalled(ctx, app)
  return { install_id: install.id, status: 'active' }
}

async function noteInstalled(ctx: InstallCtx, app: AppRow) {
  await recordConsent({ accountId: ctx.userId, actorId: ctx.actorId, purpose: 'marketplace_install', scopes: app.scopes, subject: { type: 'marketplace_app', id: app.id, name: app.name }, granted: true })
  await recordAudit({ accountId: ctx.userId, actorId: ctx.actorId, action: 'marketplace_install', resource: 'marketplace_app', resourceId: app.id, details: { scopes: app.scopes } })
}

/** Key + install token + partner webhook + template payload for an active install. */
async function activateInstall(db: DB, app: AppRow, install: InstallRow, opts: { rollbackOnWebhookFailure: boolean }): Promise<void> {
  // Template packs: apply the payload to the account.
  if (app.kind === 'template' && app.manifest?.template?.quick_replies?.length) {
    const tag = `marketplace:${app.slug}`
    const rows = app.manifest.template.quick_replies.map(q => ({ user_id: install.user_id, title: q.title, message: q.message, shortcut: q.shortcut || null, tags: [tag] }))
    check(await db.from('quick_replies').insert(rows))
  }

  if (install.granted_scopes?.length) {
    // A suspended app gets no key; the hourly job connects it once it is approved again.
    const sent = app.status === 'suspended' ? { ok: false, status: null } : await connectInstall(db, app, install)
    if (!sent.ok && opts.rollbackOnWebhookFailure) {
      const { data: row } = await db.from('marketplace_installs').select('api_key_id').eq('id', install.id).maybeSingle()
      if (row?.api_key_id) await db.from('api_keys').update({ is_active: false }).eq('id', row.api_key_id)
      if (app.kind === 'template') await db.from('quick_replies').delete().eq('user_id', install.user_id).contains('tags', [`marketplace:${app.slug}`])
      throw new MktError(502, 'partner_unreachable', 'The app’s server did not confirm the installation. Please try again later.', { partner_status: sent.status })
    }
  } else if (app.install_webhook_url) {
    const sent = await sendPartnerEvent(app, 'app.installed', { install_id: install.id, account_id: install.user_id, scopes: [] })
    await db.from('marketplace_installs').update({ webhook_status: sent.status }).eq('id', install.id)
  }
  await refreshInstallCount(db, app.id)
}

/**
 * Offers the installation's key to the app: a fresh key (nobody received the one before)
 * and a new one-time token in a signed `app.installed` event with the same install_id.
 */
async function connectInstall(db: DB, app: AppRow, install: InstallRow): Promise<{ ok: boolean; status: number | null }> {
  const { key, prefix, hash } = generateApiKey()
  let keyId = install.api_key_id
  if (!keyId) {
    const keyRow = {
      id: uuidv4(), user_id: install.user_id, name: `Marketplace: ${app.name}`.slice(0, 100), key_hash: hash, key_prefix: prefix,
      permissions: install.granted_scopes, is_active: true,
    }
    let k = await db.from('api_keys').insert({ ...keyRow, created_by: install.installed_by || install.user_id }).select('id').single()
    if (k.error && isMissingDbObject(k.error)) k = await db.from('api_keys').insert(keyRow).select('id').single()
    keyId = (check(k) as { id: string }).id
  }
  const token = generateInstallToken()
  const offered = check(await db.from('marketplace_installs').update({
    api_key_id: keyId,
    pending_key_enc: encryptSecret(key, `mkt:${install.id}`),
    install_token_hash: hashToken(token),
    install_token_expires_at: new Date(Date.now() + INSTALL_TOKEN_TTL_MS).toISOString(),
    connect_tries: (install.connect_tries || 0) + 1, connect_tried_at: new Date().toISOString(),
  }).eq('id', install.id).eq('status', 'active').is('token_exchanged_at', null).select('id')) as { id: string }[]
  // The app took its key (or the install was removed) in the same moment.
  if (!offered.length) {
    if (!install.api_key_id) await db.from('api_keys').update({ is_active: false }).eq('id', keyId)
    throw new MktError(409, 'already_connected', 'This app is already connected')
  }
  if (install.api_key_id) check(await db.from('api_keys').update({ key_hash: hash, key_prefix: prefix, is_active: true }).eq('id', keyId))

  const sent = await sendPartnerEvent(app, 'app.installed', {
    install_id: install.id, account_id: install.user_id, scopes: install.granted_scopes,
    install_token: token, token_expires_in: INSTALL_TOKEN_TTL_MS / 1000,
    exchange_url: `${appBaseUrl()}/api/v1/marketplace/token`,
  })
  await db.from('marketplace_installs').update({ webhook_status: sent.status }).eq('id', install.id)
  return sent
}

/** "Reconnect": the account asks the app's server once more to fetch its key. */
export async function reconnectInstall(db: DB, userId: string, installId: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(installId)) throw new MktError(404, 'install_not_found', 'Installation not found')
  const install = check(await db.from('marketplace_installs').select('*').eq('id', installId).eq('user_id', userId).eq('status', 'active').maybeSingle()) as InstallRow | null
  if (!install) throw new MktError(404, 'install_not_found', 'Installation not found')
  if (install.token_exchanged_at || !install.granted_scopes?.length) throw new MktError(409, 'already_connected', 'This app is already connected')
  const app = await loadApp(db, install.app_id)
  if (app.status === 'suspended') throw new MktError(409, 'app_suspended', 'This app is suspended')
  const sent = await connectInstall(db, app, install)
  if (!sent.ok) throw new MktError(502, 'reconnect_failed', 'The app’s server did not answer. We keep trying.', { partner_status: sent.status })
}

const MAX_CONNECT_TRIES = 10

/** When the job tries again after this many tries: 1, 2, 4 … hours, at most a day. */
export function nextConnectAt(tries: number, triedAt: string | null): number {
  if (!triedAt || tries < 1) return 0
  return Date.parse(triedAt) + Math.min(24, 2 ** (tries - 1)) * 3600_000 - 5 * 60_000 // the hourly job is not punctual to the minute
}

/** Hourly job: installs whose app never fetched its key get another offer. */
export async function reconnectInstalls(db: DB, limit = 20): Promise<{ tried: number; reached: number }> {
  const now = Date.now()
  const rows = check(await db.from('marketplace_installs').select('*, app:app_id!inner(*)').eq('status', 'active').is('token_exchanged_at', null)
    .neq('granted_scopes', '{}').lt('connect_tries', MAX_CONNECT_TRIES).neq('app.status', 'suspended')
    .order('connect_tried_at', { ascending: true, nullsFirst: true }).limit(200)) as (InstallRow & { app: AppRow })[]
  const due = rows.filter(r => nextConnectAt(r.connect_tries, r.connect_tried_at) <= now && !(Date.parse(r.install_token_expires_at || '') > now)).slice(0, limit)
  let reached = 0
  // Five at a time: one slow server must not use up the job's time.
  for (let i = 0; i < due.length; i += 5) {
    if (Date.now() - now > 15_000) break
    const done = await Promise.allSettled(due.slice(i, i + 5).map(({ app, ...install }) => connectInstall(db, app, install)))
    for (const d of done) {
      if (d.status === 'fulfilled') { if (d.value.ok) reached++ } else console.error('[marketplace] reconnect failed:', (d.reason as Error)?.message)
    }
  }
  return { tried: due.length, reached }
}

export async function uninstallApp(db: DB, ctx: InstallCtx, installId: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(installId)) throw new MktError(404, 'install_not_found', 'Installation not found')
  const install = check(await db.from('marketplace_installs').select('*').eq('id', installId).eq('user_id', ctx.userId).maybeSingle()) as InstallRow | null
  if (!install || install.status === 'uninstalled') throw new MktError(404, 'install_not_found', 'Installation not found')
  if (install.status === 'pending_payment') {
    // Never paid: the payment page is closed too, so that nobody pays for an app they removed.
    if ((await closeCheckout(db, install)) === 'paid') throw new MktError(409, 'already_paid', 'The payment for this app has just gone through, so it is installed now')
    if (install.payment_ref) check(await db.from('marketplace_installs').update({ status: 'uninstalled', uninstalled_at: new Date().toISOString() }).eq('id', install.id).eq('status', 'pending_payment'))
    else check(await db.from('marketplace_installs').delete().eq('id', install.id).eq('status', 'pending_payment'))
    return
  }
  const app = await loadApp(db, install.app_id)
  if (install.api_key_id) {
    // The webhooks the app registered stop with its key.
    const hooks = await db.from('zapier_hooks').delete().eq('user_id', ctx.userId).eq('api_key_id', install.api_key_id)
    if (hooks.error && !isMissingDbObject(hooks.error)) throw hooks.error
    invalidateWebhookCache(ctx.userId)
  }
  if (install.api_key_id) check(await db.from('api_keys').update({ is_active: false }).eq('id', install.api_key_id).eq('user_id', ctx.userId))
  check(await db.from('marketplace_installs').update({
    status: 'uninstalled', uninstalled_at: new Date().toISOString(), pending_key_enc: null, install_token_hash: null, install_token_expires_at: null,
  }).eq('id', install.id))
  if (app.kind === 'template') await db.from('quick_replies').delete().eq('user_id', ctx.userId).contains('tags', [`marketplace:${app.slug}`])
  if (app.install_webhook_url) await sendPartnerEvent(app, 'app.uninstalled', { install_id: install.id, account_id: install.user_id })
  await refreshInstallCount(db, app.id)
  await recordConsent({ accountId: ctx.userId, actorId: ctx.actorId, purpose: 'marketplace_install', scopes: install.granted_scopes, subject: { type: 'marketplace_app', id: app.id, name: app.name }, granted: false })
  await recordAudit({ accountId: ctx.userId, actorId: ctx.actorId, action: 'marketplace_uninstall', resource: 'marketplace_app', resourceId: app.id })
}

export async function rateApp(db: DB, userId: string, appId: string, rating: number, comment: string | null): Promise<{ avg: number; count: number }> {
  const app = await loadApp(db, appId)
  // Only accounts that installed the app (now or before) may rate it.
  const installId = (await everInstalled(db, userId, app.id))[0]?.id
  if (!installId) throw new MktError(403, 'not_installed', 'Only accounts that installed this app can rate it')
  if (app.partner_id === userId) throw new MktError(403, 'own_app', 'You cannot rate your own app')
  check(await db.from('marketplace_reviews').upsert({
    app_id: app.id, user_id: userId, install_id: installId, rating, comment: comment?.trim().slice(0, 1000) || null, updated_at: new Date().toISOString(),
  }, { onConflict: 'app_id,user_id' }))
  const all = check(await db.from('marketplace_reviews').select('rating').eq('app_id', app.id)) as { rating: number }[]
  const agg = aggregateRatings(all.map(r => r.rating))
  await db.from('marketplace_apps').update({ rating_avg: agg.avg, rating_count: agg.count }).eq('id', app.id)
  return agg
}

export async function listAppReviews(db: DB, appId: string) {
  const app = await loadApp(db, appId)
  if (app.status !== 'approved') throw new MktError(404, 'app_not_found', 'App not found')
  const rows = check(await db.from('marketplace_reviews').select('rating, comment, updated_at, user_id').eq('app_id', app.id).order('updated_at', { ascending: false }).limit(50)) as { rating: number; comment: string | null; updated_at: string; user_id: string }[]
  const { data: users } = rows.length ? await db.from('users').select('id, name').in('id', rows.map(r => r.user_id)) : { data: [] as { id: string; name: string }[] }
  const first = new Map((users || []).map(u => [u.id as string, String(u.name || '').trim().split(/\s+/)[0] || '']))
  return rows.map(r => ({ rating: r.rating, comment: r.comment, updated_at: r.updated_at, reviewer: first.get(r.user_id) || null }))
}

// ── Paid apps (Stripe) ───────────────────────────────────────────────────────
async function createInstallCheckout(db: DB, app: AppRow, userId: string, installId: string, returnUrl: string): Promise<string> {
  const { getStripe, toMinorUnits } = await import('@/lib/stripe')
  const stripe = getStripe()
  const { data: user } = await db.from('users').select('email, stripe_customer_id').eq('id', userId).maybeSingle()
  const meta = { kind: 'marketplace', install_id: installId, app_id: app.id, userId }
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    client_reference_id: userId,
    ...(user?.stripe_customer_id ? { customer: user.stripe_customer_id as string } : user?.email ? { customer_email: user.email as string } : {}),
    line_items: [{
      quantity: 1,
      price_data: { currency: app.currency.toLowerCase(), unit_amount: toMinorUnits(Number(app.price), app.currency), product_data: { name: app.name, metadata: { wabek_marketplace_app: app.id } } },
    }],
    metadata: meta,
    payment_intent_data: { metadata: meta },
    success_url: `${returnUrl}${returnUrl.includes('?') ? '&' : '?'}installed=${installId}`,
    cancel_url: returnUrl,
  })
  check(await db.from('marketplace_installs').update({ payment_ref: session.id }).eq('id', installId))
  if (!session.url) throw new MktError(502, 'checkout_failed', 'Could not start the payment')
  return session.url
}

/**
 * Closes the payment page of an install that is still waiting for its payment. 'paid':
 * the money had just arrived, so the app was installed instead. When Stripe cannot be
 * reached nothing is lost: a payment that still comes in installs the app.
 */
async function closeCheckout(db: DB, install: InstallRow): Promise<'closed' | 'paid'> {
  if (install.status !== 'pending_payment' || !install.payment_ref) return 'closed'
  const { getStripe } = await import('@/lib/stripe')
  let session: Stripe.Checkout.Session | null = null
  try {
    const { sessions } = getStripe().checkout
    try { await sessions.expire(install.payment_ref) } catch { session = await sessions.retrieve(install.payment_ref) }
  } catch (e) {
    console.error(`[marketplace] checkout ${install.payment_ref} could not be closed:`, (e as Error)?.message)
  }
  if (session?.payment_status !== 'paid') return 'closed'
  await completePaidInstall(db, session)
  return 'paid'
}

/** checkout.session.completed (mode payment, metadata.kind marketplace) — called from lib/platform-growth/hooks.ts. */
export async function completePaidInstall(db: DB, session: Stripe.Checkout.Session): Promise<void> {
  if (session.payment_status !== 'paid') return
  const installId = session.metadata?.install_id || ''
  if (!/^[0-9a-f-]{36}$/i.test(installId)) return
  const install = check(await db.from('marketplace_installs').select('*').eq('id', installId).maybeSingle()) as InstallRow | null
  if (!install || install.user_id !== session.metadata?.userId || install.app_id !== session.metadata?.app_id) {
    console.error(`[marketplace] checkout ${session.id}: install ${installId} does not match`)
    return
  }
  const app = await loadApp(db, install.app_id)
  const { fromMinorUnits } = await import('@/lib/stripe')
  const amount = fromMinorUnits(session.amount_total ?? 0, String(session.currency || app.currency))
  const split = revenueSplit(amount, Number(app.revenue_share_pct))
  const rev = await db.from('marketplace_revenue').insert({
    app_id: app.id, install_id: install.id, user_id: install.user_id, partner_id: app.partner_id, payment_ref: session.id,
    gross_amount: split.gross, currency: String(session.currency || app.currency).toUpperCase(), platform_share: split.platform, partner_share: split.partner,
  })
  const replay = rev.error?.code === '23505'
  if (!replay) check(rev)
  // Installed from here on, also when it was removed while the payment was on its way. A
  // replay only finishes what the first call did not get to; it never brings back an app
  // that was uninstalled later.
  if (install.status === 'active' || (replay && install.status !== 'pending_payment')) return
  const act = await db.from('marketplace_installs').update({ status: 'active', payment_ref: session.id, installed_at: new Date().toISOString(), uninstalled_at: null })
    .eq('id', install.id).eq('status', install.status).select('id')
  if (act.error?.code === '23505') {
    // The app is there already through another installation: a person has to refund this payment.
    console.error(`[marketplace] checkout ${session.id}: ${app.slug} is already installed for account ${install.user_id}; the second payment needs a refund`)
    return
  }
  if (!(check(act) as { id: string }[])?.length) return // the other call that ran at the same time does it
  // The account paid: keep the install even when the partner's webhook is down (webhook_status shows it).
  await activateInstall(db, app, { ...install, status: 'active' }, { rollbackOnWebhookFailure: false })
}

/** charge.refunded / charge.dispute.created — called from lib/platform-growth/hooks.ts. */
export async function refundMarketplaceCharge(db: DB, p: { kind: 'refund' | 'dispute'; charge: Stripe.Charge }): Promise<void> {
  const piId = typeof p.charge.payment_intent === 'string' ? p.charge.payment_intent : p.charge.payment_intent?.id
  if (!piId) return
  if (p.kind === 'refund' && !p.charge.refunded) return // partial refund: keep the ledger row, admin decides
  const { getStripe } = await import('@/lib/stripe')
  const sessions = await getStripe().checkout.sessions.list({ payment_intent: piId, limit: 1 })
  const session = sessions.data[0]
  if (!session || session.metadata?.kind !== 'marketplace') return
  const { data } = await db.from('marketplace_revenue').update({ status: 'refunded' }).eq('payment_ref', session.id).neq('status', 'refunded').select('install_id')
  // A refunded / disputed purchase loses the install.
  const installId = data?.[0]?.install_id as string | undefined
  if (installId) {
    const install = check(await db.from('marketplace_installs').select('*').eq('id', installId).maybeSingle()) as InstallRow | null
    if (install && install.status === 'active') await uninstallApp(db, { userId: install.user_id, actorId: install.user_id }, install.id)
  }
}

// ── Partner token exchange (public v1 API) ───────────────────────────────────
export async function exchangeInstallToken(db: DB, token: unknown) {
  if (!looksLikeInstallToken(token)) throw new MktError(400, 'invalid_token', 'Invalid install token')
  const install = check(await db.from('marketplace_installs').select('*').eq('install_token_hash', hashToken(token)).maybeSingle()) as InstallRow | null
  if (!install || install.status !== 'active' || !install.pending_key_enc) throw new MktError(400, 'invalid_token', 'Invalid install token')
  if (!install.install_token_expires_at || Date.parse(install.install_token_expires_at) < Date.now()) throw new MktError(400, 'token_expired', 'This install token has expired')
  const app = await loadApp(db, install.app_id)
  if (app.status === 'suspended') throw new MktError(403, 'app_suspended', 'This app is suspended')
  // Claim: only one request can clear the token.
  const claimed = check(await db.from('marketplace_installs').update({ install_token_hash: null, pending_key_enc: null, token_exchanged_at: new Date().toISOString() })
    .eq('id', install.id).eq('install_token_hash', hashToken(token)).select('id')) as { id: string }[]
  if (!claimed?.length) throw new MktError(400, 'invalid_token', 'Invalid install token')
  const key = decryptSecret(install.pending_key_enc, `mkt:${install.id}`)
  if (!key) throw new MktError(500, 'server_error', 'Could not read the key')
  return { api_key: key, install_id: install.id, account_id: install.user_id, scopes: install.granted_scopes, app: { id: app.id, slug: app.slug } }
}

export async function installationForKey(db: DB, userId: string, keyId: string | undefined) {
  if (!keyId) throw new MktError(403, 'not_marketplace_key', 'Use the API key your app received for this installation')
  const install = check(await db.from('marketplace_installs').select('*').eq('api_key_id', keyId).eq('user_id', userId).eq('status', 'active').maybeSingle()) as InstallRow | null
  if (!install) throw new MktError(404, 'install_not_found', 'No active installation for this key')
  const app = await loadApp(db, install.app_id)
  return { install_id: install.id, account_id: install.user_id, status: install.status, scopes: install.granted_scopes, installed_at: install.installed_at, app: { id: app.id, slug: app.slug, name: app.name } }
}

/** Cron (fork D's runner): forget keys whose install token expired unexchanged. */
export async function cleanupExpiredInstallTokens(db: DB): Promise<number> {
  const { data, error } = await db.from('marketplace_installs').update({ pending_key_enc: null, install_token_hash: null })
    .lt('install_token_expires_at', new Date().toISOString()).not('install_token_hash', 'is', null).select('id')
  if (error) { if (!isMissingDbObject(error)) console.error('[marketplace] token cleanup failed:', error.message); return 0 }
  return data?.length || 0
}

// ── Partners ─────────────────────────────────────────────────────────────────
export async function isApprovedPartner(db: DB, userId: string): Promise<boolean> {
  const { data } = await db.from('reseller_profiles').select('is_approved').eq('user_id', userId).maybeSingle()
  return data?.is_approved === true
}

export function partnerApp(a: AppRow) {
  return {
    id: a.id, slug: a.slug, kind: a.kind, category: a.category, name: a.name, manifest: a.manifest, scopes: a.scopes,
    pricing_model: a.pricing_model, price: Number(a.price) || 0, currency: a.currency, status: a.status, review_note: a.review_note,
    submitted_at: a.submitted_at, reviewed_at: a.reviewed_at, revenue_share_pct: Number(a.revenue_share_pct),
    rating_avg: Number(a.rating_avg) || 0, rating_count: a.rating_count, installs_count: a.installs_count,
    has_webhook_secret: !!a.webhook_secret, updated_at: a.updated_at, created_at: a.created_at,
  }
}

export async function listPartnerApps(db: DB, partnerId: string) {
  const apps = check(await db.from('marketplace_apps').select('*').eq('partner_id', partnerId).order('updated_at', { ascending: false })) as AppRow[]
  const revenue = check(await db.from('marketplace_revenue').select('id, app_id, gross_amount, currency, partner_share, platform_share, status, created_at, paid_at')
    .eq('partner_id', partnerId).order('created_at', { ascending: false }).limit(200)) as Array<Record<string, unknown>>
  const sums = check(await db.rpc('marketplace_partner_totals', { p_partner: partnerId })) as { status: string; currency: string; partner_share: number; sales: number }[]
  return {
    apps: apps.map(partnerApp), revenue,
    revenue_count: sums.reduce((a, s) => a + Number(s.sales), 0),
    totals: sums.map(s => ({ status: s.status, currency: s.currency, partner_share: Number(s.partner_share) })),
  }
}

function manifestErrors(errors: ManifestError[]) {
  return new MktError(400, 'invalid_manifest', 'The manifest has errors', { errors })
}

const appColumns = (m: MktManifest) => ({
  slug: m.slug, kind: m.kind, category: m.category, name: m.name, manifest: m, scopes: m.scopes,
  pricing_model: m.pricing.model, price: m.pricing.model === 'one_time' ? m.pricing.amount : 0,
  currency: m.pricing.model === 'one_time' ? m.pricing.currency : 'USD',
  install_webhook_url: m.install_webhook_url || null,
})

/** Create (no id) or update a partner's app. Returns the webhook secret once when it is created. */
export async function savePartnerApp(db: DB, partnerId: string, raw: unknown, appId?: string): Promise<{ app: ReturnType<typeof partnerApp>; webhook_secret?: string }> {
  const v = validateManifest(raw)
  if (!v.ok) throw manifestErrors(v.errors)
  const m = v.manifest
  const { data: taken } = await db.from('marketplace_apps').select('id, partner_id').ilike('slug', m.slug).limit(1)
  if (taken?.[0] && taken[0].id !== appId) throw manifestErrors([{ field: 'slug', code: 'taken' }])

  if (!appId) {
    const id = uuidv4()
    const secret = generateWebhookSecret()
    const ins = await db.from('marketplace_apps').insert({ id, partner_id: partnerId, ...appColumns(m), webhook_secret: encryptSecret(secret, `mktapp:${id}`), status: 'draft' }).select('*').single()
    if (ins.error?.code === '23505') throw manifestErrors([{ field: 'slug', code: 'taken' }])
    return { app: partnerApp(check(ins) as AppRow), webhook_secret: secret }
  }
  const app = await loadApp(db, appId)
  if (app.partner_id !== partnerId) throw new MktError(404, 'app_not_found', 'App not found')
  if (app.status === 'suspended') throw new MktError(409, 'app_suspended', 'This app is suspended. Contact support.')
  // An approved app that changes goes back to review (and leaves the marketplace until re-approved).
  const status = app.status === 'approved' || app.status === 'in_review' ? 'in_review' : 'draft'
  const upd = await db.from('marketplace_apps').update({
    ...appColumns(m), status, review_checklist: {}, sandbox_result: null, updated_at: new Date().toISOString(),
    ...(status === 'in_review' ? { submitted_at: new Date().toISOString() } : {}),
  }).eq('id', app.id).select('*').single()
  if (upd.error?.code === '23505') throw manifestErrors([{ field: 'slug', code: 'taken' }])
  return { app: partnerApp(check(upd) as AppRow) }
}

export async function rotatePartnerSecret(db: DB, partnerId: string, appId: string): Promise<string> {
  const app = await loadApp(db, appId)
  if (app.partner_id !== partnerId) throw new MktError(404, 'app_not_found', 'App not found')
  const secret = generateWebhookSecret()
  check(await db.from('marketplace_apps').update({ webhook_secret: encryptSecret(secret, `mktapp:${app.id}`), updated_at: new Date().toISOString() }).eq('id', app.id))
  return secret
}

export async function submitPartnerApp(db: DB, partnerId: string, appId: string) {
  const app = await loadApp(db, appId)
  if (app.partner_id !== partnerId) throw new MktError(404, 'app_not_found', 'App not found')
  if (!['draft', 'rejected'].includes(app.status)) throw new MktError(409, 'bad_status', 'This app is already submitted')
  const v = validateManifest(app.manifest)
  if (!v.ok) throw manifestErrors(v.errors)
  return partnerApp(check(await db.from('marketplace_apps').update({ status: 'in_review', submitted_at: new Date().toISOString(), review_checklist: {}, review_note: null }).eq('id', app.id).select('*').single()) as AppRow)
}

export async function deletePartnerApp(db: DB, partnerId: string, appId: string) {
  const app = await loadApp(db, appId)
  if (app.partner_id !== partnerId) throw new MktError(404, 'app_not_found', 'App not found')
  if (app.installs_count > 0 || app.status === 'approved') throw new MktError(409, 'app_in_use', 'Apps that are listed or installed cannot be deleted')
  const { count } = await db.from('marketplace_installs').select('id', { count: 'exact', head: true }).eq('app_id', app.id)
  if (count) throw new MktError(409, 'app_in_use', 'Apps that are listed or installed cannot be deleted')
  check(await db.from('marketplace_apps').delete().eq('id', app.id))
}

// ── Admin review ─────────────────────────────────────────────────────────────
export function adminApp(a: AppRow, partner?: { name: string | null; email: string | null }) {
  return {
    ...partnerApp(a), install_webhook_url: a.install_webhook_url, review_checklist: sanitizeChecklist(a.review_checklist),
    checklist_items: checklistFor(a), sandbox_result: a.sandbox_result, partner_name: partner?.name || null, partner_email: partner?.email || null,
  }
}

export async function adminListApps(db: DB, status: string | null) {
  let q = db.from('marketplace_apps').select('*')
  if (status) q = q.eq('status', status)
  const apps = check(await q.order('submitted_at', { ascending: true, nullsFirst: false }).limit(300)) as AppRow[]
  const ids = Array.from(new Set(apps.map(a => a.partner_id)))
  const { data: users } = ids.length ? await db.from('users').select('id, name, email').in('id', ids) : { data: [] as { id: string; name: string; email: string }[] }
  const byId = new Map((users || []).map(u => [u.id as string, { name: (u.name as string) || null, email: (u.email as string) || null }]))
  const { data: counts } = await db.from('marketplace_apps').select('status')
  const totals: Record<string, number> = {}
  for (const r of counts || []) totals[r.status as string] = (totals[r.status as string] || 0) + 1
  return { apps: apps.map(a => adminApp(a, byId.get(a.partner_id))), totals }
}

export async function adminSaveChecklist(db: DB, appId: string, checklist: unknown, revenueSharePct?: unknown) {
  const app = await loadApp(db, appId)
  const patch: Record<string, unknown> = { review_checklist: sanitizeChecklist(checklist) }
  if (revenueSharePct !== undefined) {
    const n = typeof revenueSharePct === 'string' && !revenueSharePct.trim() ? NaN : revenueSharePct === null ? NaN : Number(revenueSharePct)
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new MktError(400, 'invalid_share', 'Revenue share must be between 0 and 100')
    patch.revenue_share_pct = Math.round(n * 100) / 100
  }
  return adminApp(check(await db.from('marketplace_apps').update(patch).eq('id', app.id).select('*').single()) as AppRow)
}

export async function adminSandboxPing(db: DB, appId: string): Promise<SandboxResult> {
  const app = await loadApp(db, appId)
  if (!app.install_webhook_url) throw new MktError(400, 'no_webhook', 'This app has no install webhook')
  const r = await sendPartnerEvent(app, 'app.ping', { sandbox: true, message: 'WABEK marketplace review ping. No account data is included.' })
  const result: SandboxResult = { ok: r.ok, status: r.status, latency_ms: r.latency_ms, ...(r.error ? { error: r.error } : {}), at: new Date().toISOString() }
  const checklist = sanitizeChecklist(app.review_checklist)
  if (!r.ok) delete checklist.webhook_sandbox_ok
  check(await db.from('marketplace_apps').update({ sandbox_result: result, review_checklist: checklist }).eq('id', app.id))
  return result
}

export async function adminDecide(db: DB, adminId: string, appId: string, decision: 'approve' | 'reject' | 'suspend' | 'reinstate', note: string | null) {
  const app = await loadApp(db, appId)
  const now = new Date().toISOString()
  let status: AppRow['status']
  if (decision === 'approve') {
    if (!['in_review', 'rejected', 'suspended'].includes(app.status)) throw new MktError(409, 'bad_status', 'Only submitted apps can be approved')
    const v = validateManifest(app.manifest)
    if (!v.ok) throw manifestErrors(v.errors)
    if (!checklistComplete(app, app.review_checklist)) throw new MktError(409, 'checklist_incomplete', 'Tick every review item first')
    if (app.install_webhook_url && !app.sandbox_result?.ok) throw new MktError(409, 'sandbox_required', 'Run a successful sandbox ping first')
    status = 'approved'
  } else if (decision === 'reject') {
    if (app.status !== 'in_review') throw new MktError(409, 'bad_status', 'Only submitted apps can be sent back')
    if (!note?.trim()) throw new MktError(400, 'note_required', 'Tell the partner what to change')
    status = 'rejected'
  } else if (decision === 'suspend') {
    if (app.status !== 'approved') throw new MktError(409, 'bad_status', 'Only listed apps can be suspended')
    if (!note?.trim()) throw new MktError(400, 'note_required', 'Add a reason')
    status = 'suspended'
  } else {
    if (app.status !== 'suspended') throw new MktError(409, 'bad_status', 'Only suspended apps can be reinstated')
    status = 'in_review'
  }
  const out = check(await db.from('marketplace_apps').update({ status, review_note: note?.trim().slice(0, 2000) || null, reviewed_by: adminId, reviewed_at: now, updated_at: now }).eq('id', app.id).select('*').single()) as AppRow
  forgetSuspendedApps()
  await recordAudit({ accountId: null, actorId: adminId, action: `marketplace_${decision}`, resource: 'marketplace_app', resourceId: app.id, details: { note } })
  return adminApp(out)
}

export async function adminRevenue(db: DB) {
  // Rows that still have to be paid first ('unpaid' sorts after 'refunded' and 'paid').
  const rows = check(await db.from('marketplace_revenue').select('*').order('status', { ascending: false }).order('created_at', { ascending: false }).limit(300)) as Array<Record<string, unknown>>
  const appIds = Array.from(new Set(rows.map(r => r.app_id as string)))
  const userIds = Array.from(new Set(rows.flatMap(r => [r.partner_id as string, r.user_id as string])))
  const [{ data: apps }, { data: users }] = await Promise.all([
    appIds.length ? db.from('marketplace_apps').select('id, name').in('id', appIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    userIds.length ? db.from('users').select('id, name, email').in('id', userIds) : Promise.resolve({ data: [] as { id: string; name: string; email: string }[] }),
  ])
  const appName = new Map((apps || []).map(a => [a.id as string, a.name as string]))
  const userName = new Map((users || []).map(u => [u.id as string, String(u.name || u.email || '')]))
  return rows.map(r => ({ ...r, app_name: appName.get(r.app_id as string) || null, partner_name: userName.get(r.partner_id as string) || null, account_name: userName.get(r.user_id as string) || null }))
}

export async function adminMarkRevenuePaid(db: DB, ids: string[], reference: string | null) {
  const valid = ids.filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 200)
  if (!valid.length) throw new MktError(400, 'nothing_selected', 'Select at least one row')
  const rows = check(await db.from('marketplace_revenue').update({ status: 'paid', paid_at: new Date().toISOString(), paid_reference: reference?.trim().slice(0, 200) || null })
    .in('id', valid).eq('status', 'unpaid').select('id')) as { id: string }[]
  return rows.length
}

export type { ReviewItem }
