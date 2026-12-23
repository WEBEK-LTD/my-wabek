/**
 * Outgoing webhooks (Integrations → Outgoing Webhooks). Server-side only.
 *
 * A subscription is a `zapier_hooks` row: { user_id, event, target_url,
 * secret }. When an event happens, every active subscription of that tenant
 * for that event receives:
 *
 *   POST <target_url>
 *   Content-Type: application/json
 *   X-WABEK-Event: <event>
 *   X-WABEK-Delivery: <uuid>
 *   X-WABEK-Timestamp: <unix seconds>
 *   X-WABEK-Signature: sha256=<hex HMAC-SHA256(secret, `${timestamp}.${body}`)>
 *
 *   { "event": "...", "created_at": "<ISO>", "data": { ... } }
 *
 * Delivery is SSRF-safe (safeFetch), 5 s timeout, no redirects to private
 * hosts. A failed delivery is stored in `webhook_deliveries` and retried by
 * the scheduler cron (retryWebhookDeliveries) with backoff.
 *
 * Emitting never throws: a webhook problem must never break the caller.
 */
import { hooksOfSuspendedApps } from './platform-growth/marketplace/suspended'
import { createHmac, randomBytes } from 'crypto'
import { v4 as uuidv4 } from 'uuid'
import { supabaseAdmin } from './supabase'
import { safeFetch } from './security'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { isPlaceholderPhone } from './channels/types'

/**
 * `message_sent` sources whose delivery nobody waits for: campaign batches keep running for many
 * seconds, bot replies run inside the inbound webhook's short time (a failed delivery is retried).
 * Every other send waits: the function may be frozen as soon as it has answered.
 */
export const NO_AWAIT_WEBHOOK_SOURCES = new Set(['campaign', 'automation', 'chatbot', 'ai_assistant'])

export const WEBHOOK_EVENTS = [
  'message_received',
  'message_sent',
  'message_status',
  'contact_created',
  'campaign_completed',
  'opt_out',
  'opt_in',
  'chatbot_triggered',
  'link_clicked',
  // CRM (lib/crm): sent only while the plan has allow_crm_api
  'deal.created',
  'deal.stage_changed',
  'deal.won',
  'deal.lost',
  // Zapier / Make triggers (crm/channels #103) — emitted by commerce, support desk and scheduling
  'order.paid',
  'ticket.created',
  'appointment.booked',
] as const

export type WebhookEvent = typeof WEBHOOK_EVENTS[number]

export function isWebhookEvent(v: unknown): v is WebhookEvent {
  return typeof v === 'string' && (WEBHOOK_EVENTS as readonly string[]).includes(v)
}

const DELIVERY_TIMEOUT_MS = 5000
/** Webhooks of the Integrations page an account can have; Zapier / Make subscriptions have their own limit of the same size. */
export const MAX_MANUAL_HOOKS = 100
/** Every subscription an account can have is called: nothing is shown as active and stays silent. */
const MAX_HOOKS_PER_EVENT = 200
const MAX_ATTEMPTS = 6
/** A paused webhook's events wait this long for it to be resumed. */
export const PAUSED_KEEP_MS = 3 * 24 * 60 * 60_000
const PAUSED_RECHECK_MS = 60 * 60_000
/** Time between two queued deliveries to one endpoint (see `queueWebhookEvents`). */
const QUEUE_STEP_MS = 1500
// Delay before attempt n+1 (n = attempts already made)
const BACKOFF_MINUTES = [1, 5, 15, 60, 180]

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('hex')}`
}

export function signWebhookBody(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
}

interface HookRow {
  id: string
  user_id: string
  target_url: string
  secret?: string | null
  trigger_count?: number | null
  /** Consecutive failed deliveries (migration 032); reset by a success. */
  failure_count?: number | null
  event?: string | null
  /** zapier_hooks.secret does not exist yet (pre-032): deliver unsigned. */
  noSecretColumn?: boolean
}

// Migration 032 adds zapier_hooks.secret / last_status / last_error /
// failure_count and webhook_deliveries. Until it has run, hooks are
// selected without the new columns and delivered unsigned (previous
// behaviour), outcomes are recorded with the legacy columns only, and failed
// deliveries are not queued for retry.
let _hooksLegacySchema = false

type HookQuery = (columns: string) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>

async function selectHooks(base: string, run: HookQuery): Promise<{ data: unknown; error: { message: string } | null; legacy: boolean }> {
  if (!_hooksLegacySchema) {
    const r = await run(`${base}, secret, failure_count`)
    if (!r.error || !isMissingDbObject(r.error)) return { ...r, legacy: false }
    warnMissingOnce('zapier_hooks.secret (webhooks delivered unsigned)', r.error)
    _hooksLegacySchema = true
  }
  const r = await run(base)
  return { ...r, legacy: true }
}

function markLegacy(rows: HookRow[], legacy: boolean): HookRow[] {
  return legacy ? rows.map(r => ({ ...r, noSecretColumn: true })) : rows
}

// Per-instance cache of "which events does this tenant subscribe to", so
// hot paths (every sent message) do not query the DB when nobody listens.
const subsCache = new Map<string, { events: Set<string>; exp: number }>()
const SUBS_TTL_MS = 30_000

export function invalidateWebhookCache(userId: string): void {
  subsCache.delete(userId)
}

async function subscribedEvents(userId: string): Promise<Set<string>> {
  const hit = subsCache.get(userId)
  if (hit && hit.exp > Date.now()) return hit.events
  const { data, error } = await supabaseAdmin().from('zapier_hooks')
    .select('event').eq('user_id', userId).eq('is_active', true).limit(200)
  if (error) { console.error('[webhooks] subscriptions could not be read:', error.message); return new Set() }
  const events = new Set<string>((data || []).map(r => String(r.event)))
  subsCache.set(userId, { events, exp: Date.now() + SUBS_TTL_MS })
  if (subsCache.size > 5000) {
    const now = Date.now()
    subsCache.forEach((v, k) => { if (v.exp < now) subsCache.delete(k) })
  }
  return events
}

async function ensureSecret(hook: HookRow): Promise<string | null> {
  if (hook.noSecretColumn) return null
  if (hook.secret) return hook.secret
  // Hooks created before signing existed: generate one now (the owner can
  // reveal it by rotating the secret in Integrations).
  const secret = generateWebhookSecret()
  await supabaseAdmin().from('zapier_hooks').update({ secret }).eq('id', hook.id).is('secret', null)
  const { data } = await supabaseAdmin().from('zapier_hooks').select('secret').eq('id', hook.id).maybeSingle()
  return String(data?.secret || secret)
}

async function deliver(hook: HookRow, event: string, deliveryId: string, body: string):
  Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const secret = await ensureSecret(hook)
    const timestamp = String(Math.floor(Date.now() / 1000))
    const r = await safeFetch(hook.target_url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'WABEK-Webhooks/1.0',
        'X-WABEK-Event': event,
        'X-WABEK-Delivery': deliveryId,
        'X-WABEK-Timestamp': timestamp,
        ...(secret ? { 'X-WABEK-Signature': `sha256=${signWebhookBody(secret, timestamp, body)}` } : {}),
      },
      body,
      timeoutMs: DELIVERY_TIMEOUT_MS,
      maxBytes: 64 * 1024,
      httpsOnly: true,
    })
    if (r.status >= 200 && r.status < 300) return { ok: true, status: r.status }
    return { ok: false, status: r.status, error: `HTTP ${r.status}` }
  } catch (e) {
    const msg = (e as Error)?.name === 'AbortError' ? 'Timeout' : ((e as Error)?.message || 'Delivery failed')
    return { ok: false, error: msg.slice(0, 300) }
  }
}

/**
 * A subscription whose endpoint failed this many deliveries IN A ROW (no
 * success in between) is paused automatically, and the owner is notified.
 * Retries of the same event count too, so a dead endpoint is paused after
 * a few events. Resuming it (Integrations) resets the counter.
 */
export const WEBHOOK_AUTO_DISABLE_AFTER = 25

async function recordOutcome(hook: HookRow, outcome: { ok: boolean; status?: number; error?: string }): Promise<void> {
  const db = supabaseAdmin()
  try {
    if (outcome.ok) {
      const legacy = { last_triggered_at: new Date().toISOString(), trigger_count: (hook.trigger_count || 0) + 1 }
      const { error } = await db.from('zapier_hooks').update({
        ...legacy,
        last_status: outcome.status ?? null,
        last_error: null,
        ...(hook.noSecretColumn ? {} : { failure_count: 0 }),
      }).eq('id', hook.id)
      // last_status / last_error from 032 missing → keep the legacy counters.
      if (error && isMissingDbObject(error)) {
        warnMissingOnce('zapier_hooks.last_status/last_error', error)
        await db.from('zapier_hooks').update(legacy).eq('id', hook.id)
      }
    } else {
      const failures = (hook.failure_count || 0) + 1
      const disable = !hook.noSecretColumn && failures >= WEBHOOK_AUTO_DISABLE_AFTER
      const { error } = await db.from('zapier_hooks').update({
        last_status: outcome.status ?? null,
        last_error: outcome.error || null,
        ...(hook.noSecretColumn ? {} : { failure_count: failures }),
        ...(disable ? { is_active: false } : {}),
      }).eq('id', hook.id)
      if (error && isMissingDbObject(error)) warnMissingOnce('zapier_hooks.last_status/last_error', error)
      hook.failure_count = failures
      if (disable && !error) {
        invalidateWebhookCache(hook.user_id)
        console.warn(`[webhooks] hook ${hook.id} paused after ${failures} consecutive failed deliveries`)
        const { insertCodedNotification } = await import('./notification-codes')
        await insertCodedNotification({
          userId: hook.user_id,
          type: 'warning',
          code: 'webhook_paused',
          params: { url: hook.target_url, n: failures, error: outcome.error || 'error' },
          title: 'Webhook paused after repeated failures',
          body: `${hook.target_url} failed ${failures} deliveries in a row (${outcome.error || 'error'}). Fix the endpoint, then resume it in Integrations → Webhooks. Events that are waiting are kept for 3 days.`,
          link: '/dashboard/integrations',
        })
      }
    }
  } catch { /* non-critical */ }
}

function nextAttemptAt(attemptsMade: number): string {
  const mins = BACKOFF_MINUTES[Math.min(attemptsMade - 1, BACKOFF_MINUTES.length - 1)] || 60
  return new Date(Date.now() + mins * 60_000).toISOString()
}

let _deliveriesMissing = false

async function activeHooks(userId: string, event: WebhookEvent): Promise<HookRow[]> {
  const sel = await selectHooks('id, user_id, target_url, trigger_count', cols => supabaseAdmin().from('zapier_hooks')
    .select(cols)
    .eq('user_id', userId).eq('event', event).eq('is_active', true)
    .limit(MAX_HOOKS_PER_EVENT))
  if (sel.error) throw new Error(`subscriptions could not be read: ${sel.error.message}`)
  const hooks = markLegacy((sel.data as HookRow[] | null) || [], sel.legacy)
  if (!hooks.length) return hooks
  const resting = await hooksOfSuspendedApps(userId)
  return resting.size ? hooks.filter(h => !resting.has(h.id)) : hooks
}

/**
 * Many events at once (an import, a store sync): they wait in
 * `webhook_deliveries` and the scheduler sends them one after another, so the
 * caller is not held up and the endpoint is not flooded. Never throws.
 */
export async function queueWebhookEvents(userId: string, event: WebhookEvent, items: Record<string, unknown>[]): Promise<void> {
  if (!items.length) return
  try {
    if (!(await subscribedEvents(userId)).has(event)) return
    const db = supabaseAdmin()
    const created_at = new Date().toISOString()
    for (const hook of await activeHooks(userId, event)) {
      const { data: last } = await db.from('webhook_deliveries').select('next_attempt_at').eq('hook_id', hook.id)
        .eq('status', 'pending').eq('attempts', 0).order('next_attempt_at', { ascending: false }).limit(1).maybeSingle()
      const from = Math.max(Date.now(), last ? Date.parse(String(last.next_attempt_at)) + QUEUE_STEP_MS : 0)
      for (let i = 0; i < items.length; i += 500) {
        const { error } = await db.from('webhook_deliveries').insert(items.slice(i, i + 500).map((data, n) => ({
          user_id: userId, hook_id: hook.id, event, payload: { event, created_at, data }, status: 'pending', attempts: 0,
          next_attempt_at: new Date(from + (i + n) * QUEUE_STEP_MS).toISOString(),
        })))
        if (error) throw new Error(error.message)
      }
    }
  } catch (e) {
    console.error('[webhooks] could not queue events:', (e as Error)?.message)
  }
}

export interface NewContact { id: string; phone?: string | null; name?: string | null; email?: string | null; tags?: string[] | null }

const contactPayload = (c: NewContact, source: string, extra?: Record<string, unknown>) => ({
  contact_id: c.id, phone: isPlaceholderPhone(c.phone) ? null : c.phone || null, name: c.name || null, email: c.email || null, tags: c.tags || [], source, ...extra,
})

/** "New contact" (webhook, Zapier, Make): call it once for every contact that was really added. `bulk`: part of an import or sync. */
export async function newContact(userId: string, c: NewContact, source: string, opts: { bulk?: boolean; extra?: Record<string, unknown> } = {}): Promise<void> {
  const data = contactPayload(c, source, opts.extra)
  if (opts.bulk) await queueWebhookEvents(userId, 'contact_created', [data])
  else await emitWebhookEvent(userId, 'contact_created', data)
}

export async function newContacts(userId: string, list: NewContact[], source: string, extra?: Record<string, unknown>): Promise<void> {
  await queueWebhookEvents(userId, 'contact_created', list.map(c => contactPayload(c, source, extra)))
}

/**
 * Send `event` to every active subscription of `userId`. Resolves when every
 * delivery finished (bounded by the 5 s timeout); never rejects.
 */
export async function emitWebhookEvent(userId: string | null | undefined, event: WebhookEvent, data: Record<string, unknown>): Promise<void> {
  if (!userId) return
  try {
    const events = await subscribedEvents(userId)
    if (!events.has(event)) return

    const db = supabaseAdmin()
    const hooks = await activeHooks(userId, event)
    if (!hooks.length) return

    const payload = { event, created_at: new Date().toISOString(), data }
    const body = JSON.stringify(payload)

    await Promise.allSettled(hooks.map(async hook => {
      const deliveryId = uuidv4()
      const outcome = await deliver(hook, event, deliveryId, body)
      await recordOutcome(hook, outcome)
      if (!outcome.ok && !_deliveriesMissing) {
        const { error: insErr } = await db.from('webhook_deliveries').insert({
          id: deliveryId, user_id: userId, hook_id: hook.id, event, payload,
          status: 'pending', attempts: 1,
          last_status: outcome.status ?? null, last_error: outcome.error || null,
          next_attempt_at: nextAttemptAt(1),
        })
        if (insErr) {
          if (isMissingDbObject(insErr)) { _deliveriesMissing = true; warnMissingOnce('webhook_deliveries (no retries)', insErr) }
          else console.error('[webhooks] could not queue retry:', insErr.message)
        }
      }
    }))
  } catch (e) {
    console.error('[webhooks] emit failed:', (e as Error)?.message)
  }
}

/** Send a signed test payload to one subscription (Integrations → Test). */
export async function sendTestWebhook(hookId: string, userId: string): Promise<{ ok: boolean; status?: number; error?: string }> {
  const db = supabaseAdmin()
  const sel = await selectHooks('id, user_id, target_url, trigger_count, event', cols => db.from('zapier_hooks')
    .select(cols)
    .eq('id', hookId).eq('user_id', userId).maybeSingle())
  const found = sel.data as (HookRow & { event: string }) | null
  if (!found) return { ok: false, error: 'Webhook not found' }
  const hook = sel.legacy ? { ...found, noSecretColumn: true } : found
  const body = JSON.stringify({
    event: hook.event,
    created_at: new Date().toISOString(),
    test: true,
    data: { from: '201234567890', name: 'Test Contact', message: 'Test message from WABEK', type: 'text' },
  })
  return deliver(hook as HookRow, String(hook.event), uuidv4(), body)
}

/** A paused webhook: its events wait for Resume, those older than three days are given up. */
async function holdPaused(hookId: string): Promise<void> {
  const db = supabaseAdmin()
  const now = Date.now()
  const gone = new Date(now - PAUSED_KEEP_MS).toISOString()
  const soon = new Date(now + 3 * 60_000).toISOString() // also the row this run has just claimed
  await db.from('webhook_deliveries').update({ status: 'failed', last_error: 'Webhook paused for more than 3 days' })
    .eq('hook_id', hookId).eq('status', 'pending').lt('created_at', gone)
  await db.from('webhook_deliveries').update({ next_attempt_at: new Date(now + PAUSED_RECHECK_MS).toISOString() })
    .eq('hook_id', hookId).eq('status', 'pending').lte('next_attempt_at', soon)
}

/** After Resume: the waiting events go out in their order, one every 1.5 seconds. Returns how many. Never throws. */
export async function resumeDeliveries(hookId: string): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db.rpc('webhook_resume_deliveries', { p_hook: hookId, p_step_ms: QUEUE_STEP_MS })
  if (!error) return Number(data) || 0
  if (isMissingDbObject(error)) warnMissingOnce('webhook_resume_deliveries', error)
  else console.error('[webhooks] waiting events could not be brought forward:', error.message)
  return 0 // the hourly check sends them
}

/** Whether the account may add one more webhook on the Integrations page. */
export async function manualHooksLeft(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin().from('zapier_hooks').select('id, source').eq('user_id', userId).limit(1000)
  if (error && isMissingDbObject(error)) return true
  if (error) throw new Error(error.message)
  return (data || []).filter(h => !h.source || h.source === 'manual').length < MAX_MANUAL_HOOKS
}

/** Sends the due deliveries: failed ones again, queued ones for the first time. Called by the scheduler cron every minute. */
export async function retryWebhookDeliveries(limit = 40): Promise<{ retried: number; delivered: number }> {
  const db = supabaseAdmin()
  const { data: due, error } = await db.from('webhook_deliveries')
    .select('id, hook_id, event, payload, attempts')
    .eq('status', 'pending')
    .lte('next_attempt_at', new Date().toISOString())
    .order('next_attempt_at', { ascending: true })
    .limit(limit)
  if (error) {
    if (isMissingDbObject(error)) warnMissingOnce('webhook_deliveries (no retries)', error)
    return { retried: 0, delivered: 0 }
  }
  if (!due?.length) return { retried: 0, delivered: 0 }

  let delivered = 0
  const nowIso = new Date().toISOString()
  const pausedSeen = new Set<string>()
  // Two groups, so that an endpoint gets at most half of them at the same moment.
  const half = Math.ceil(due.length / 2)
  for (const group of [due.slice(0, half), due.slice(half)]) await Promise.allSettled(group.map(async row => {
    // Claim THIS row with a conditional update: only the run that moves
    // next_attempt_at forward while it is still due delivers it, so
    // overlapping cron runs never deliver the same row twice.
    const { data: claimed, error: claimErr } = await db.from('webhook_deliveries')
      .update({ next_attempt_at: new Date(Date.now() + 2 * 60_000).toISOString() })
      .eq('id', row.id).eq('status', 'pending').lte('next_attempt_at', nowIso)
      .select('id')
    if (claimErr || !claimed?.length) return

    const sel = await selectHooks('id, user_id, target_url, trigger_count, is_active', cols => db.from('zapier_hooks')
      .select(cols)
      .eq('id', row.hook_id).maybeSingle())
    const found = sel.data as (HookRow & { is_active?: boolean | null }) | null
    const hook = found && sel.legacy ? { ...found, noSecretColumn: true } : found
    if (sel.error) return // tried again in two minutes
    if (!hook) {
      await db.from('webhook_deliveries').update({ status: 'failed', last_error: 'Webhook removed' }).eq('id', row.id)
      return
    }
    // Like a paused webhook: the events wait and go out once the app is approved again.
    if (hook.is_active === false || (await hooksOfSuspendedApps(hook.user_id)).has(hook.id)) {
      if (!pausedSeen.has(hook.id)) { pausedSeen.add(hook.id); await holdPaused(hook.id) }
      return
    }
    const outcome = await deliver(hook as HookRow, String(row.event), String(row.id), JSON.stringify(row.payload))
    await recordOutcome(hook as HookRow, outcome)
    const attempts = (row.attempts ?? 1) + 1
    if (outcome.ok) {
      delivered++
      await db.from('webhook_deliveries').update({
        status: 'delivered', attempts, last_status: outcome.status ?? null, last_error: null,
        delivered_at: new Date().toISOString(),
      }).eq('id', row.id)
    } else {
      await db.from('webhook_deliveries').update({
        status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
        attempts, last_status: outcome.status ?? null, last_error: outcome.error || null,
        next_attempt_at: nextAttemptAt(attempts),
      }).eq('id', row.id)
    }
  }))
  return { retried: due.length, delivered }
}
