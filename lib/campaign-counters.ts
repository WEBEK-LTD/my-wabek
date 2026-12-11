// Message delivery statuses and the campaign counters derived from them.
// Server-side only (the pure helpers at the top are also unit-checked).
//
// One message moves pending → sent → delivered → read. Receipts can arrive
// late, twice (Meta retries) or out of order, so a status only ever moves
// FORWARD, and every counter change is derived from the real transition
// (old status → new status) of one message row:
//
//   status     contributes to
//   pending    sent                       (accepted by the API, no receipt yet)
//   sent       sent
//   delivered  sent + delivered
//   read       sent + delivered + read    (a read message was delivered)
//   failed     failed
//
// 'failed' only replaces pending / sent; a later delivered / read receipt
// still wins over 'failed' (Meta sometimes reports a failure, then delivers).
// The counters on `campaigns` are changed with increment_campaign_counters()
// (migration 041, atomic) — never written from an in-memory total.
import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingDbObject, warnMissingOnce } from './db-compat'

export type DeliveryStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed'

export interface CounterDelta { sent: number; delivered: number; read: number; failed: number }

const RANK: Record<Exclude<DeliveryStatus, 'failed'>, number> = { pending: 0, sent: 1, delivered: 2, read: 3 }

export const ZERO_DELTA: CounterDelta = { sent: 0, delivered: 0, read: 0, failed: 0 }

/** Provider status → our status ('played' voice notes count as read). Unknown → null. */
export function normalizeStatus(s: unknown): DeliveryStatus | null {
  const v = String(s ?? '').toLowerCase()
  if (v === 'played') return 'read'
  if (v === 'waiting' || v === 'queued') return 'pending'
  if (v === 'pending' || v === 'sent' || v === 'delivered' || v === 'read' || v === 'failed') return v
  return null
}

/** Whether a message in status `prev` may move to `next` (forward only; see the header). */
export function canTransition(prev: unknown, next: unknown): boolean {
  const n = normalizeStatus(next)
  if (!n) return false
  const p = normalizeStatus(prev)
  if (!p) return true // no / unknown status yet: anything valid may be recorded
  if (p === n) return false
  if (n === 'failed') return p === 'pending' || p === 'sent'
  if (p === 'failed') return n === 'delivered' || n === 'read'
  return RANK[n] > RANK[p]
}

/** What one message in `status` contributes to the campaign counters. */
export function statusContribution(status: unknown): CounterDelta {
  switch (normalizeStatus(status)) {
    case 'pending':
    case 'sent': return { sent: 1, delivered: 0, read: 0, failed: 0 }
    case 'delivered': return { sent: 1, delivered: 1, read: 0, failed: 0 }
    case 'read': return { sent: 1, delivered: 1, read: 1, failed: 0 }
    case 'failed': return { sent: 0, delivered: 0, read: 0, failed: 1 }
    default: return { ...ZERO_DELTA }
  }
}

/**
 * Counter change for a message moving prev → next. A stored row without a
 * status was counted as sent when it was inserted, so it is treated as 'sent'.
 */
export function counterDelta(prev: unknown, next: unknown): CounterDelta {
  if (!canTransition(prev, next)) return { ...ZERO_DELTA }
  const a = statusContribution(normalizeStatus(prev) ? prev : 'sent')
  const b = statusContribution(next)
  return { sent: b.sent - a.sent, delivered: b.delivered - a.delivered, read: b.read - a.read, failed: b.failed - a.failed }
}

export const isZeroDelta = (d: CounterDelta) => !d.sent && !d.delivered && !d.read && !d.failed


// ── Atomic increments ──────────────────────────────────────────────────────

type Db = SupabaseClient<any, any, any>

// When increment_campaign_counters() is missing (041 not applied), skip the
// RPC for a while instead of paying a failing round trip on every update.
let rpcMissingUntil = 0

/**
 * Add `d` to the campaign's counters. Atomic through increment_campaign_counters()
 * (migration 041); before that migration, a read-then-write fallback (the
 * old behaviour) that at least never resets a counter. Never throws.
 */
export async function incrementCampaignCounters(db: Db, campaignId: string | null | undefined, d: Partial<CounterDelta>): Promise<boolean> {
  if (!campaignId) return false
  const delta: CounterDelta = { sent: d.sent || 0, delivered: d.delivered || 0, read: d.read || 0, failed: d.failed || 0 }
  if (isZeroDelta(delta)) return true
  try {
    if (rpcMissingUntil < Date.now()) {
      const { error } = await db.rpc('increment_campaign_counters', {
        p_campaign: campaignId, p_sent: delta.sent, p_delivered: delta.delivered, p_read: delta.read, p_failed: delta.failed,
      })
      if (!error) return true
      if (!isMissingDbObject(error)) {
        console.error('[campaign-counters] increment failed:', error.message)
        return false
      }
      warnMissingOnce('increment_campaign_counters()', error)
      rpcMissingUntil = Date.now() + 5 * 60 * 1000
    }
    const { data: row, error: readErr } = await db.from('campaigns')
      .select('sent_count, delivered_count, read_count, failed_count').eq('id', campaignId).maybeSingle()
    if (readErr || !row) return false
    const r = row as Record<string, number | null>
    const next = (k: string, v: number) => Math.max(0, (Number(r[k]) || 0) + v)
    const { error: writeErr } = await db.from('campaigns').update({
      ...(delta.sent ? { sent_count: next('sent_count', delta.sent) } : {}),
      ...(delta.delivered ? { delivered_count: next('delivered_count', delta.delivered) } : {}),
      ...(delta.read ? { read_count: next('read_count', delta.read) } : {}),
      ...(delta.failed ? { failed_count: next('failed_count', delta.failed) } : {}),
    }).eq('id', campaignId)
    if (writeErr) console.error('[campaign-counters] fallback write failed:', writeErr.message)
    return !writeErr
  } catch (e) {
    console.error('[campaign-counters] increment error:', (e as Error)?.message)
    return false
  }
}

/**
 * Record a delivery receipt on one message row: compare-and-set on the
 * current status (so a Meta retry or a concurrent receipt never counts
 * twice), forward-only, then the matching campaign counter change.
 * `extra(row)` may add fields to the same update (e.g. merged error meta).
 * Returns the status that was replaced when the row changed.
 */
export async function applyMessageStatus(db: Db, p: {
  rowId: string
  next: DeliveryStatus
  /** Current row, when the caller already read it (saves a round trip). */
  row?: { status?: string | null; campaign_id?: string | null; meta?: unknown } | null
  extra?: (row: { status: string | null; meta: Record<string, unknown> }) => Record<string, unknown>
}): Promise<{ changed: boolean; prev: string | null; campaignId: string | null }> {
  let row = p.row || null
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!row || attempt > 0) {
      const { data } = await db.from('messages').select('status, campaign_id, meta').eq('id', p.rowId).maybeSingle()
      if (!data) return { changed: false, prev: null, campaignId: null }
      row = data as typeof row
    }
    const prev = (row?.status ?? null) as string | null
    const campaignId = (row?.campaign_id ?? null) as string | null
    if (!canTransition(prev, p.next)) return { changed: false, prev, campaignId }
    const meta = (row?.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>
    const extra = p.extra ? p.extra({ status: prev, meta }) : {}
    // Message logs (migration 375 ff.): when each status arrived, in meta.status_at.
    // Only when the current meta was read (never overwrite meta we have not seen).
    const metaKnown = !!row && Object.prototype.hasOwnProperty.call(row, 'meta')
    if (metaKnown) {
      const base = (extra.meta && typeof extra.meta === 'object' ? extra.meta : meta) as Record<string, unknown>
      const at = (base.status_at && typeof base.status_at === 'object' ? base.status_at : {}) as Record<string, unknown>
      extra.meta = { ...base, status_at: { ...at, [p.next]: new Date().toISOString() } }
    }
    let q = db.from('messages').update({ status: p.next, ...extra }).eq('id', p.rowId)
    q = prev === null ? q.is('status', null) : q.eq('status', prev)
    const { data: updated, error } = await q.select('id')
    if (error) {
      console.error('[campaign-counters] status update failed:', error.message)
      return { changed: false, prev, campaignId }
    }
    if (updated?.length) {
      if (campaignId) await incrementCampaignCounters(db, campaignId, counterDelta(prev, p.next))
      return { changed: true, prev, campaignId }
    }
    // Someone else changed the row in between: re-read and decide again.
  }
  return { changed: false, prev: row?.status ?? null, campaignId: row?.campaign_id ?? null }
}
