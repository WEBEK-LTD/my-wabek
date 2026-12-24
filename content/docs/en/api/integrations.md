---
title: "CRM connectors API"
description: "GET /api/v1/integrations/orders, GET and POST /api/v1/integrations/shipments, POST /api/v1/integrations/deals-won — orders, shipment tracking and won deals from the CRM connectors."
seo_description: "Read orders and shipments from your CRM connectors over the API, track a shipment, and report a won deal from another system to WABEK."
section: api
order: 16
slug: api/integrations
---

# CRM connectors API

These endpoints expose data from [CRM connectors](/docs/integrations/connectors) to your own systems. They use the same authentication as the rest of the API: send your key in `X-API-Key` (or `Authorization: Bearer <key>`). See [Authentication](/docs/api/authentication). The limit is 100 requests per minute per key.

| Endpoint | Key permission |
|---|---|
| `GET /api/v1/integrations/orders` | `contacts:read` |
| `GET /api/v1/integrations/shipments` | `contacts:read` |
| `POST /api/v1/integrations/shipments` | `send` |
| `POST /api/v1/integrations/deals-won` | `contacts:write` |

## List orders

```
GET /api/v1/integrations/orders
```

Orders synced from your connected stores (Salla, Zid, Shopify, Trendyol, ikas) and from Foodics, most recently updated first.

| Parameter | Type | Description |
|---|---|---|
| `stage` | string | `pending`, `confirmed`, `processing`, `shipped`, `delivered`, `cancelled`, `refunded` or `unknown` |
| `connection_id` | string | Only orders from one connection |
| `phone` | string | Customer phone, digits with country code |
| `updated_since` | string (ISO 8601) | Only orders synced at or after this time |
| `page` | integer | Page number, default `1` |
| `limit` | integer | `1`–`100`, default `50` |

`200 OK`

```json
{
  "orders": [
    {
      "id": "7a1c2e3f-4b5d-4c6e-8f90-a1b2c3d4e5f6",
      "provider": "salla",
      "connection_id": "1f2e3d4c-5b6a-4987-8a7b-6c5d4e3f2a1b",
      "external_id": "1874502233",
      "stage": "shipped",
      "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
      "synced_at": "2026-12-01T10:15:00.000Z",
      "number": "218734",
      "isCod": true,
      "paid": false,
      "total": { "amount": 250, "currency": "SAR" },
      "customer": { "externalId": "99812", "name": "Sara Ali", "phone": "966500000000", "email": "sara@example.com" },
      "items": [{ "name": "Abaya", "quantity": 1, "unitPrice": 250 }],
      "trackingNumber": "3215478890",
      "trackingUrl": "https://www.aramex.com/track/results?ShipmentNumber=3215478890"
    }
  ],
  "pagination": { "page": 1, "limit": 50, "total": 1, "has_more": false }
}
```

The order object is the normalized shape WABEK uses for every store. Fields a store does not provide are left out.

## List shipments

```
GET /api/v1/integrations/shipments
```

| Parameter | Type | Description |
|---|---|---|
| `tracking_number` | string | Only this AWB |
| `page` | integer | Page number, default `1` |
| `limit` | integer | `1`–`100`, default `50` |

Each shipment has `tracking_number`, `tracking_url`, `stage` (`created`, `picked_up`, `in_transit`, `out_for_delivery`, `delivered`, `failed_attempt`, `returned`, `cancelled`, `unknown`), `status_text` (the carrier's own text), `recipient_phone`, `recipient_name`, `order_reference`, `notify_whatsapp`, `last_checked_at`, `delivered_at` and timestamps.

## Track a shipment

```
POST /api/v1/integrations/shipments
```

Follows an AWB created outside WABEK and sends WhatsApp tracking updates to the recipient. The carrier must be connected in WABEK.

| Field | Type | Required | Description |
|---|---|---|---|
| `carrier` | string | Yes | `aramex`, `smsa`, `bosta`, `yurtici` or `mng` |
| `tracking_number` | string | Yes | The AWB number |
| `recipient_phone` | string | No | WhatsApp number with country code. Without it, no messages are sent |
| `recipient_name` | string | No | Used in the message |
| `order_reference` | string | No | Your order number, shown in the message |
| `notify` | boolean | No | `false` to track without sending messages. Default `true` |

`201 Created` returns `{ "shipment": { "id", "tracking_number", "tracking_url", "stage", "created_at" } }`. Sending the same carrier and AWB again updates the existing shipment.

## Report a won deal

```
POST /api/v1/integrations/deals-won
```

Creates a sale order or invoice in each connected CRM or accounting system whose **When a deal is won** setting is on. A deal `id` is processed only once per connection.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | Yes | Your deal ID |
| `title` | string | Yes | Deal title, used as the line description |
| `amount` | number | No | Deal value |
| `currency` | string | No | ISO 4217 code, default `SAR` |
| `contact` | object | No | `{ "name", "phone", "email" }` of the customer |

`200 OK` returns `{ "results": [ { "connectionId", "provider", "externalId" } ] }`; an entry has `error` instead of `externalId` when that system refused the request.

## Errors

| Status | `code` | Meaning |
|---|---|---|
| `400` | `missing_fields`, `invalid_carrier`, `carrier_not_connected` | The request is incomplete, or the carrier is unknown or not connected |
| `401` | `unauthorized` | Missing or invalid API key |
| `403` | `permission_denied` | The key does not have the permission in the table above |
| `403` | `plan_limit` | Your plan does not include this connector category |
| `429` | `rate_limited` | Over 100 requests per minute |

## Examples

```bash
curl "https://waabek.com/api/v1/integrations/orders?stage=pending&limit=20" \
  -H "X-API-Key: $WABEK_API_KEY"

curl -X POST "https://waabek.com/api/v1/integrations/shipments" \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"carrier":"aramex","tracking_number":"3215478890","recipient_phone":"966500000000","recipient_name":"Sara","order_reference":"1042"}'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/integrations/deals-won", {
  method: "POST",
  headers: { "X-API-Key": process.env.WABEK_API_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({
    id: "deal-5531",
    title: "Annual support contract",
    amount: 12000,
    currency: "SAR",
    contact: { name: "Omar", phone: "966511111111", email: "omar@example.com" },
  }),
});
console.log(await res.json());
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/integrations/shipments');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_POST           => true,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY'), 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS     => json_encode([
        'carrier'         => 'bosta',
        'tracking_number' => '7234561',
        'recipient_phone' => '201000000000',
    ]),
]);
echo curl_exec($ch);
curl_close($ch);
```

```python
import os
import requests

resp = requests.get(
    "https://waabek.com/api/v1/integrations/orders",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    params={"updated_since": "2026-12-01T00:00:00Z", "limit": 100},
    timeout=30,
)
for order in resp.json()["orders"]:
    print(order["provider"], order.get("number"), order["stage"])
```
