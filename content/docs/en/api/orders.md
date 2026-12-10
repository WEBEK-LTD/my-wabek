---
title: "Orders and COD confirmation"
description: "POST /api/v1/orders — send an order to WABEK; cash-on-delivery orders get a WhatsApp confirmation with Confirm and Cancel."
section: api
order: 14
slug: api/orders
---

# Orders and COD confirmation

```
POST /api/v1/orders
GET  /api/v1/orders
GET  /api/v1/orders/{id}
POST /api/v1/orders/{id}
```

Send your store's orders to WABEK. When the order is paid on delivery (`payment_method: "cod"`) and the confirmation bot is on (**CRM → COD confirmation → Settings**), the customer receives a WhatsApp message with **Confirm**, **Cancel** and **Another date**. The answer, reminders and timeouts update the order; read its `status` with `GET`.

Orders paid by transfer (`payment_method: "transfer"`) are not messaged; they are matched with payment receipts the customer sends on WhatsApp.

Requires a plan with API access and with the COD confirmation feature (depends on your plan). Keys with restricted permissions need `send` to create or change orders and `contacts:read` to read them.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` |

## Create an order

| Field | Type | Required | Description |
|---|---|---|---|
| `phone` | string | yes | Customer's WhatsApp number in international format. Local numbers are accepted only when a default country code is set in the bot settings. |
| `total` | number | yes | Amount to collect. |
| `external_id` | string | no | Your order id. Sending the same `external_id` again returns the existing order (no second message). |
| `order_number` | string | no | Number shown to the customer (defaults to `external_id`). |
| `customer_name` | string | no | Used in the message. |
| `currency` | string | no | ISO code, for example `EGP`. |
| `items` | array | no | `[{ "name": "...", "quantity": 1, "price": 100 }]`, up to 50. |
| `shipping_address` | string | no | |
| `payment_method` | string | no | `cod` (default), `transfer` or `other`. |
| `language` | string | no | `ar`, `en`, `fr` or `tr`. Defaults to the bot setting. |
| `instance_id` | string | no | Number to send from. Defaults to the bot setting, then your default number. |
| `send_confirmation` | boolean | no | `false` stores the order without messaging the customer. |
| `source` | string | no | `api` (default), `woocommerce` or `wix`. With `woocommerce`, WABEK writes the result back to the store when WooCommerce keys are saved in the settings. |

### Behavior

- Orders from numbers on your block list, and high-risk orders when "Hold high-risk orders" is on, are stored with `status: "flagged"` and are not messaged.
- On the WhatsApp Cloud API, a customer who has not written to you in the last 24 hours can only receive an approved template. Set the template in the bot settings, otherwise the order gets `status: "failed"` with `status_reason` explaining why.
- On WhatsApp Web the message lists numbered options (1 confirm, 2 cancel, 3 another date).

### Response `201`

```json
{
  "order": {
    "id": "3f1c2b9a-1d2e-4f5a-8b9c-0123456789ab",
    "source": "api",
    "external_id": "1042",
    "order_number": "1042",
    "customer_name": "Ahmed Ali",
    "phone": "201001234567",
    "currency": "EGP",
    "total": 1250,
    "payment_method": "cod",
    "payment_status": "unpaid",
    "status": "awaiting_reply",
    "risk_score": 0,
    "risk_reasons": [],
    "sent_at": "2026-12-10T09:30:00.000Z",
    "created_at": "2026-12-10T09:30:00.000Z"
  },
  "created": true
}
```

`200` with `"created": false` when the `external_id` already exists.

### Order status

| `status` | Meaning |
|---|---|
| `pending` | Being sent |
| `awaiting_reply` | Message sent, waiting for the customer |
| `reschedule_requested` | The customer asked for another date and is choosing it |
| `confirmed` | Confirmed by the customer or your team |
| `rescheduled` | Confirmed with a new delivery date (`rescheduled_to`) |
| `cancelled` | Cancelled |
| `no_answer` | No answer within the time set in the bot settings |
| `flagged` | Held for review (block list or high risk) |
| `failed` | Could not be sent (`status_reason`) |
| `not_required` | Stored without a confirmation (not COD, or the bot is off) |

## List and read orders

`GET /api/v1/orders?status=confirmed&phone=201001234567&limit=50&offset=0` returns `{ "orders": [...], "total": 12 }`.

`GET /api/v1/orders/{id}` returns one order. To look it up by your own id: `GET /api/v1/orders/1042?by=external_id&source=api`.

## Cancel or mark paid

`POST /api/v1/orders/{id}` with `{ "action": "cancel" }` or `{ "action": "mark_paid" }` — for example when the order was cancelled or paid in your store. The change is not written back to the store.

## Errors

| Status | `code` | Reason |
|---|---|---|
| `400` | `invalid_order` | Missing `phone` or invalid `total` |
| `400` | `invalid_phone` | The number is not in international format |
| `401` | | Invalid API key |
| `403` | `plan_no_api` | Your plan has no API access |
| `403` | `permission_denied` | The key lacks `send` / `contacts:read` |
| `404` | | Order not found |
| `429` | `rate_limited` | More than 100 requests per minute |

## Examples

```bash
curl -X POST https://waabek.com/api/v1/orders \
  -H "X-API-Key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"external_id":"1042","phone":"+201001234567","customer_name":"Ahmed Ali","total":1250,"currency":"EGP","payment_method":"cod"}'
```

```javascript
const res = await fetch('https://waabek.com/api/v1/orders', {
  method: 'POST',
  headers: { 'X-API-Key': 'YOUR_API_KEY', 'Content-Type': 'application/json' },
  body: JSON.stringify({ external_id: '1042', phone: '+201001234567', customer_name: 'Ahmed Ali', total: 1250, currency: 'EGP', payment_method: 'cod' }),
})
const { order } = await res.json()
console.log(order.status)
```

```php
$ch = curl_init('https://waabek.com/api/v1/orders');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['X-API-Key: YOUR_API_KEY', 'Content-Type: application/json'],
  CURLOPT_POSTFIELDS => json_encode(['external_id' => '1042', 'phone' => '+201001234567', 'total' => 1250, 'currency' => 'EGP', 'payment_method' => 'cod']),
]);
$order = json_decode(curl_exec($ch), true)['order'];
```

```python
import requests

r = requests.post(
    "https://waabek.com/api/v1/orders",
    headers={"X-API-Key": "YOUR_API_KEY"},
    json={"external_id": "1042", "phone": "+201001234567", "total": 1250, "currency": "EGP", "payment_method": "cod"},
)
print(r.json()["order"]["status"])
```
