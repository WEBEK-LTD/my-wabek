// Other parts of WABEK that follow an order (delivery stops, …) add a handler
// here. It runs after the order was created and after every change of its
// status, payments, address or total. Server-side only.
import type { OrderRow } from './orders'

export type OrderChange = 'created' | 'status' | 'payment' | 'address' | 'total'
type Handler = (order: OrderRow, reason: OrderChange) => Promise<void>

const handlers: Handler[] = [
  // The courier's stop follows its order. Loaded here because deliveries themselves change orders.
  async order => (await import('@/lib/delivery/server')).followOrder(order.user_id, 'commerce', order.id),
]

/** Never throws: the order is already saved when this runs. */
export async function orderChanged(order: OrderRow, reason: OrderChange): Promise<void> {
  for (const handler of handlers) {
    try { await handler(order, reason) } catch (e) { console.error(`[commerce] order hook (${reason}):`, (e as Error)?.message) }
  }
}
