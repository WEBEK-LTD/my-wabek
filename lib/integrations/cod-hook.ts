// COD orders of the connector stores (Salla, Zid, Shopify, ikas) and the COD
// confirmation bot (lib/crm-qw/cod.ts), both ways: the bot's decision is pushed
// to the store through the connector and saved in the sync store; what the
// store did with the order ends the bot's question. Server-only.
import type { OrderSource, OrderTransition } from '../crm-qw/cod'
import type { ConnectionRow, Db } from './server'
import { contextFor, errorText, logEvent } from './server'
import { STORE_CONNECTORS } from './providers'
import type { NormalizedOrder, OrderStage } from './types'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Bot transition / order status → the order stage pushed to the store (null = nothing to push). */
export function stageForCodOrder(status: string, t: OrderTransition | null, noAnswerAction?: string): OrderStage | null {
  if (t === 'mark_paid') return null
  if (status === 'confirmed' || status === 'rescheduled') return 'confirmed'
  if (status === 'cancelled') return 'cancelled'
  if (status === 'no_answer') return noAnswerAction === 'cancel' ? 'cancelled' : null
  return null
}

/** False = the store has no status for this decision. Throws on failure so the bot records store_sync_status = failed and retries. */
export async function pushCodOrderToStore(db: Db, order: any, t: OrderTransition | null, note: string): Promise<boolean> {
  const stage = stageForCodOrder(String(order.status), t, order.status_reason === 'no_answer_cancelled' ? 'cancel' : undefined)
  if (!stage) return false
  const { data: rec } = await db.from('integration_records')
    .select('id, connection_id, external_id, stage, data, integration_connections!inner(*)')
    .eq('user_id', order.user_id).eq('kind', 'order').eq('external_id', String(order.external_id))
    .eq('integration_connections.provider', order.source).neq('integration_connections.status', 'disconnected')
    // A store that was connected again has the order twice: the connection of today counts.
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!rec) throw new Error('connector_order_not_found')
  const row = (rec as any).integration_connections as ConnectionRow
  if (!row || row.status === 'disconnected') throw new Error('connector_disconnected')
  const connector = STORE_CONNECTORS[row.provider]
  if (!connector?.pushOrderStatus) throw new Error('connector_no_status_push')
  try {
    await connector.pushOrderStatus(await contextFor(row, db), rec.external_id, stage, { note })
  } catch (e) {
    await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'order.status', status: 'error', externalId: rec.external_id, detail: errorText(e) })
    throw e
  }
  const { afterOrderStage, nextStage } = await import('./engine')
  const next = nextStage((rec as any).stage, stage)
  const data = { ...((rec as any).data || {}), stage: next, codDecision: stage === 'confirmed' ? 'confirm' : 'cancel', codDecidedAt: new Date().toISOString() }
  await db.from('integration_records').update({ stage: next, data }).eq('id', rec.id)
  await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: stage === 'confirmed' ? 'cod.confirm' : 'cod.cancel', externalId: rec.external_id })
  // The customer has the bot's answer; the invoice waits for exactly this.
  await afterOrderStage(db, row, rec.id, data as NormalizedOrder).catch(e =>
    logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'invoice.create', status: 'error', externalId: rec.external_id, detail: errorText(e) }))
  return true
}

/** An order cancelled, paid or shipped in the store is no longer waiting for the customer's answer. Never throws. */
export async function codOrderChangedInStore(db: Db, row: ConnectionRow, o: NormalizedOrder): Promise<void> {
  try {
    const { applyStoreNewsFor } = await import('../crm-qw/cod')
    await applyStoreNewsFor(row.user_id, row.provider as OrderSource, o.externalId, {
      cancelled: o.stage === 'cancelled', refunded: o.stage === 'refunded', paid: o.paid, shipped: o.stage === 'shipped' || o.stage === 'delivered',
    })
  } catch (e) {
    await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: 'cod.store_change', status: 'error', externalId: o.externalId, detail: errorText(e) })
  }
}
