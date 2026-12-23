// Public surface of the commerce module for other parts of WABEK.
//
// Store connectors (crm/integrations: Salla, Zid, Shopify, Trendyol, Ikas …):
//   upsertProducts(ownerId, 'salla', products)         catalog rows keyed on (source, external_id)
//   upsertExternalOrder(ownerId, 'salla', order, { notify })  orders keyed on (source, external_id);
//                                                      the customer is only messaged with notify: true
//   updateOrderStatus(ownerId, orderId, { to })        status + customer notification
// Receipt reading (InstaPay / Vodafone Cash screenshots):
//   findOrdersForPaymentMatch(ownerId, { amount, currency, reference, phone, text })
//     → [{ order, score, reasons }] best first (reference > amount still due > phone > currency)
//   recordPayment(ownerId, { orderId, amount, provider: 'manual', method: 'instapay' })
// Plan check before doing any of it: getCommerceAccess(ownerId).commerce
export { getCommerceAccess } from './access'
export { upsertProducts, adjustStock, findProductByCode, type ProductInput, type ProductRow } from './catalog'
export {
  createOrder, getOrder, updateOrderStatus, recordPayment, setOrderAddress, sendOrderSummary,
  findOrdersForPaymentMatch, upsertExternalOrder, CommerceError,
  type OrderRow, type OrderItemRow, type ExternalOrderInput, type Address,
} from './orders'
export { createPayment, availableMethods } from './payments'
export { handleCommerceInbound } from './chat'
export { getCommerceSettings } from './settings'
export * from './constants'
export { applyCommerceReceipt, openCommerceOrders, undoCommerceReceipt } from './receipts-hook'
