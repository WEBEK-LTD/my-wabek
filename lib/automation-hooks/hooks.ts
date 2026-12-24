// Zapier / Make REST hooks — server side. A subscription IS a zapier_hooks row
// (lib/outgoing-webhooks.ts delivers, signs, retries and auto-pauses it); this
// file only creates / removes / lists them and serves trigger samples.
import { v4 as uuidv4 } from 'uuid'
import { supabaseAdmin } from '@/lib/supabase'
import { assertPublicUrl } from '@/lib/security'
import { generateWebhookSecret, invalidateWebhookCache, resumeDeliveries } from '@/lib/outgoing-webhooks'
import { isMissingDbObject } from '@/lib/db-compat'
import { crmApiAllowed } from '@/lib/crm/plan'
import { appointmentPayload, flattenEventData, hookLabel, orderPayload, ticketPayload, validTargetUrl, type HookSource, type TriggerKey } from './catalog'

type DB = ReturnType<typeof supabaseAdmin>

/** REST-hook subscriptions per account (Zapier creates one per Zap). */
export const MAX_REST_HOOKS = 100

export type SubscribeResult =
  | { ok: true; hook: { id: string; event: string; target_url: string; source: HookSource; created_at: string }; secret: string }
  | { ok: false; status: number; error: string; code: string }

export async function subscribeHook(userId: string, input: { event: TriggerKey; target_url: unknown; source: HookSource; label?: unknown; apiKeyId?: string | null }): Promise<SubscribeResult> {
  const db = supabaseAdmin()
  const url = validTargetUrl(input.target_url)
  if (!url) return { ok: false, status: 400, error: 'target_url must be a public https URL', code: 'invalid_target_url' }
  try { await assertPublicUrl(url, { httpsOnly: true }) } catch {
    return { ok: false, status: 400, error: 'target_url must be a public https URL', code: 'invalid_target_url' }
  }
  if (input.event.startsWith('deal.') && !(await crmApiAllowed(userId))) {
    return { ok: false, status: 403, error: 'Your plan does not include CRM webhooks.', code: 'crm_api_disabled' }
  }
  // Same target + event already subscribed (Zapier retrying a subscribe): reuse it.
  const { data: existing } = await db.from('zapier_hooks').select('id, event, target_url, source, created_at, secret')
    .eq('user_id', userId).eq('event', input.event).eq('target_url', url).neq('source', 'manual').limit(1)
  if (existing?.[0]) {
    const e = existing[0]
    await db.from('zapier_hooks').update({ is_active: true, failure_count: 0, last_error: null }).eq('id', e.id)
    invalidateWebhookCache(userId)
    await resumeDeliveries(String(e.id))
    return { ok: true, hook: { id: e.id, event: e.event, target_url: e.target_url, source: e.source, created_at: e.created_at }, secret: e.secret || '' }
  }

  const { count, error: cErr } = await db.from('zapier_hooks').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).neq('source', 'manual')
  if (cErr) throw cErr
  if ((count || 0) >= MAX_REST_HOOKS) return { ok: false, status: 409, error: `At most ${MAX_REST_HOOKS} subscriptions`, code: 'too_many_hooks' }

  const secret = generateWebhookSecret()
  const row = {
    id: uuidv4(), user_id: userId, target_url: url, event: input.event, is_active: true,
    label: hookLabel(input.source, input.event, input.label), source: input.source,
    api_key_id: input.apiKeyId || null, secret, created_at: new Date().toISOString(),
  }
  const { data, error } = await db.from('zapier_hooks').insert(row).select('id, event, target_url, source, created_at').single()
  if (error) throw error
  invalidateWebhookCache(userId)
  return { ok: true, hook: data as { id: string; event: string; target_url: string; source: HookSource; created_at: string }, secret }
}

/** Removes a REST-hook subscription (never one made on the Integrations page). */
export async function unsubscribeHook(userId: string, id: string): Promise<boolean> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('zapier_hooks').delete().eq('id', id).eq('user_id', userId).neq('source', 'manual').select('id')
  if (error) throw error
  invalidateWebhookCache(userId)
  return !!data?.length
}

export interface RestHookRow {
  id: string; event: string; target_url: string; source: HookSource; label: string | null; is_active: boolean
  last_triggered_at: string | null; trigger_count: number; last_status: number | null; last_error: string | null
  failure_count: number; created_at: string
  /** Paused: events that wait for Resume. */
  waiting?: number
}

/** Dashboard list (target URLs are Zapier/Make endpoints: shown host-only by the UI). */
export async function listRestHooks(db: DB, userId: string): Promise<RestHookRow[]> {
  const { data, error } = await db.from('zapier_hooks')
    .select('id, event, target_url, source, label, is_active, last_triggered_at, trigger_count, last_status, last_error, failure_count, created_at')
    .eq('user_id', userId).neq('source', 'manual').order('created_at', { ascending: false }).limit(MAX_REST_HOOKS)
  if (error) throw error
  const rows = (data || []) as RestHookRow[]
  await Promise.all(rows.filter(h => !h.is_active).map(async h => {
    const { count } = await db.from('webhook_deliveries').select('id', { count: 'exact', head: true }).eq('hook_id', h.id).eq('status', 'pending')
    h.waiting = count || 0
  }))
  return rows
}

// ── Samples (Zapier performList / Make "sample" and polling fallback) ────────

const clampLimit = (v: unknown, d = 3) => Math.min(Math.max(parseInt(String(v ?? d), 10) || d, 1), 50)

/**
 * The account's latest real records for a trigger, in the same flattened
 * shape the REST hook delivers. Empty when the account has none (or the area
 * is not set up on this server).
 */
export async function sampleItems(db: DB, userId: string, event: TriggerKey, limitRaw?: unknown): Promise<Record<string, unknown>[]> {
  const limit = clampLimit(limitRaw)
  const flat = (data: Record<string, unknown>) => flattenEventData(event, data)
  const safe = async <T>(p: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> => {
    const { data, error } = await p
    if (error) { if (isMissingDbObject(error)) return []; throw error }
    return data || []
  }
  switch (event) {
    case 'contact_created': {
      const rows = await safe<Record<string, unknown>>(db.from('contacts').select('id, phone, name, email, tags, source, created_at')
        .eq('user_id', userId).order('created_at', { ascending: false }).limit(limit))
      return rows.map(c => flat({ contact_id: c.id, phone: c.phone, name: c.name ?? null, email: c.email ?? null, tags: c.tags || [], source: c.source ?? null, created_at: c.created_at }))
    }
    case 'message_received':
    case 'message_sent': {
      const inbound = event === 'message_received'
      const rows = await safe<Record<string, unknown>>(db.from('messages')
        .select('id, wa_message_id, contact_id, instance_id, type, content, media_url, created_at, contacts(name, phone)')
        .eq('user_id', userId).eq('direction', inbound ? 'inbound' : 'outbound').order('created_at', { ascending: false }).limit(limit))
      return rows.map(m => {
        const c = (m.contacts || {}) as { name?: string | null; phone?: string | null }
        return flat({
          id: m.id, message_id: m.wa_message_id ?? null, ...(inbound ? { from: c.phone ?? null, name: c.name ?? null } : { to: c.phone ?? null }),
          message: m.content, type: m.type, media_url: m.media_url ?? null, contact_id: m.contact_id, instance_id: m.instance_id, created_at: m.created_at,
        })
      })
    }
    case 'opt_out':
    case 'opt_in': {
      const rows = await safe<Record<string, unknown>>(db.from('contacts').select('id, phone, opted_out, updated_at')
        .eq('user_id', userId).eq('opted_out', event === 'opt_out').order('updated_at', { ascending: false }).limit(limit))
      return rows.map(c => flat({ id: `${c.id}:${event}`, phone: c.phone, contact_id: c.id, opted_out: c.opted_out, source: 'sample', created_at: c.updated_at }))
    }
    case 'deal.created':
    case 'deal.stage_changed':
    case 'deal.won':
    case 'deal.lost': {
      let q = db.from('crm_deals').select('id, title, value, currency, status, pipeline_id, stage_id, probability, expected_close_date, contact_id, lost_reason, source, created_at, updated_at, stage_changed_at, closed_at')
        .eq('user_id', userId)
      if (event === 'deal.won') q = q.eq('status', 'won')
      if (event === 'deal.lost') q = q.eq('status', 'lost')
      const order = event === 'deal.stage_changed' ? 'stage_changed_at' : event === 'deal.created' ? 'created_at' : 'closed_at'
      const rows = await safe<Record<string, unknown>>(q.order(order, { ascending: false, nullsFirst: false }).limit(limit))
      const stageIds = Array.from(new Set(rows.map(r => String(r.stage_id))))
      const names = new Map<string, string>()
      if (event === 'deal.stage_changed' && stageIds.length) {
        const st = await safe<{ id: string; name: string }>(db.from('crm_stages').select('id, name').eq('user_id', userId).in('id', stageIds))
        for (const s of st) names.set(s.id, s.name)
      }
      return rows.map(d => flat({
        deal: { ...d, value: Number(d.value) },
        ...(event === 'deal.stage_changed' ? { to_stage: { id: d.stage_id, name: names.get(String(d.stage_id)) ?? null } } : {}),
        ...(event === 'deal.lost' ? { lost_reason: d.lost_reason ?? null } : {}),
      }))
    }
    case 'order.paid': {
      const rows = await safe<Record<string, unknown>>(db.from('commerce_orders')
        .select('id, number, status, payment_status, payment_method, currency, customer_name, customer_phone, contact_id, source, total, amount_paid, subtotal, delivery_fee, created_at, updated_at')
        .eq('user_id', userId).eq('payment_status', 'paid').order('updated_at', { ascending: false }).limit(limit))
      return rows.map(o => flat(orderPayload(o)))
    }
    case 'ticket.created': {
      const rows = await safe<Record<string, unknown>>(db.from('helpdesk_tickets')
        .select('id, number, subject, description, priority, status, source, tags, contact_id, conversation_id, assignee_id, first_response_due_at, resolution_due_at, created_at')
        .eq('user_id', userId).order('created_at', { ascending: false }).limit(limit))
      return rows.map(t => flat(ticketPayload(t)))
    }
    case 'appointment.booked': {
      const rows = await safe<Record<string, unknown>>(db.from('appointments')
        .select('id, service_id, staff_id, contact_id, customer_name, customer_phone, customer_email, starts_at, ends_at, status, source, currency, notes, price, deposit_amount, created_at')
        .eq('user_id', userId).order('created_at', { ascending: false }).limit(limit))
      return rows.map(a => flat(appointmentPayload(a)))
    }
  }
  return []
}
