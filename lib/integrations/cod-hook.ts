// Store push-back for COD orders handled by the COD confirmation bot
// (lib/crm-qw/cod.ts). The bot calls this hook for orders whose source is a
// connector store (Salla, Zid, Shopify, ikas); it pushes the decision to the
// store through the connector and updates the sync store. Server-only.
import type { OrderTransition } from '../crm-qw/cod'
import type { ConnectionRow, Db } from './server'
import { contextFor, errorText, logEvent } from './server'
import { STORE_CONNECTORS } from './providers'
import type { OrderStage } from './types'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Bot transition / order status → the order stage pushed to the store (null = nothing to push). */
export function stageForCodOrder(status: string, t: OrderTransition | null, noAnswerAction?: string): OrderStage | null {
  if (t === 'mark_paid') return null
  if (status === 'confirmed' || status === 'rescheduled') return 'confirmed'
  if (status === 'cancelled') return 'cancelled'
  if (status === 'no_answer') return noAnswerAction === 'cancel' ? 'cancelled' : null
  return null
}

/** Throws on failure so the bot records store_sync_status = failed and retries. */
export async function pushCodOrderToStore(db: Db, order: any, t: OrderTransition | null, note: string): Promise<void> {
  const { data: rec } = await db.from('integration_records')
    .select('id, connection_id, external_id, data, integration_connections!inner(*)')
    .eq('user_id', order.user_id).eq('kind', 'order').eq('external_id', String(order.external_id))
    .eq('integration_connections.provider', order.source).limit(1).maybeSingle()
  if (!rec) throw new Error('connector_order_not_found')
  const row = (rec as any).integration_connections as ConnectionRow
  if (!row || row.status === 'disconnected') throw new Error('connector_disconnected')
  const connector = STORE_CONNECTORS[row.provider]
  if (!connector?.pushOrderStatus) throw new Error('connector_no_status_push')
  const stage = stageForCodOrder(String(order.status), t, order.status_reason === 'no_answer_cancelled' ? 'cancel' : undefined)
  if (!stage) return
  try {
    await connector.pushOrderStatus(await contextFor(row, db), rec.external_id, stage, { note })
  } catch (e) {
    await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'order.status', status: 'error', externalId: rec.external_id, detail: errorText(e) })
    throw e
  }
  await db.from('integration_records').update({
    stage, data: { ...((rec as any).data || {}), codDecision: stage === 'confirmed' ? 'confirm' : 'cancel', codDecidedAt: new Date().toISOString() },
  }).eq('id', rec.id)
  await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: stage === 'confirmed' ? 'cod.confirm' : 'cod.cancel', externalId: rec.external_id })
}
