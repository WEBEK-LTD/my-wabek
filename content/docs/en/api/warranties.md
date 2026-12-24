---
title: "Warranties"
description: "GET / POST /api/v1/warranties — list a customer's product warranties and register new ones."
seo_description: "List and register product warranties with /api/v1/warranties. WABEK reminds the customer on WhatsApp before a warranty ends, with an offer to extend it."
section: api
order: 30
slug: api/warranties
---

# Warranties

```
GET  /api/v1/warranties
POST /api/v1/warranties
```

Read and register product warranties for your customers. WABEK reminds the customer on WhatsApp before a warranty ends (with an offer to extend it) and shows the warranty on the contact in the dashboard.

Requires a plan with **Warranties & maintenance**. A key needs `contacts:read` to list and `contacts:write` to create.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## List warranties

| Query parameter | Type | Description |
|---|---|---|
| `phone` | string | Customer number in international format, e.g. `966500000000` |
| `contact_id` | string (UUID) | Customer ID (instead of `phone`) |
| `status` | string | `active` (includes expiring), `expiring` (30 days or less left), `expired` or `void` |
| `limit` | integer | `1`–`500`. Default `100` |
| `page` | integer | Default `1` |

Without `phone` or `contact_id` you get the account's warranties, soonest expiry first. An unknown `phone` returns an empty list.

## Register a warranty

| Field | Type | Required | Description |
|---|---|---|---|
| `phone` | string | yes* | Customer number. A new contact is created when the number is unknown |
| `contact_id` | string (UUID) | yes* | Existing customer (instead of `phone`) |
| `name` | string | no | Name for a new contact |
| `product_name` | string | yes | Product, up to 160 characters |
| `serial_number` | string | no | Serial number |
| `purchase_date` | string (`YYYY-MM-DD`) | no | Purchase date |
| `starts_on` | string (`YYYY-MM-DD`) | no | Start of coverage. Default: `purchase_date`, else today |
| `months` | integer | yes** | Length of the warranty, `1`–`240` |
| `expires_on` | string (`YYYY-MM-DD`) | yes** | Last covered day (instead of `months`) |
| `remind_days_before` | integer | no | WhatsApp reminder this many days before the end, `0`–`365` (`0` = none). Default `30` |
| `notes` | string | no | Internal notes |

\* Send `phone` or `contact_id`. \*\* Send `months` or `expires_on`. With `months`, a 12-month warranty starting on `2026-01-15` ends on `2027-01-14`.

## Response

`200 OK` (list) · `201 Created` (register)

```json
{
  "warranty": {
    "id": "5c0a1b2c-3d4e-4f50-8a1b-2c3d4e5f6a7b",
    "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    "product_name": "Split AC 18000 BTU",
    "serial_number": "AC18-55K21",
    "purchase_date": "2026-12-01",
    "starts_on": "2026-12-01",
    "expires_on": "2028-11-30",
    "status": "active",
    "state": "active",
    "source": "api",
    "remind_days_before": 30,
    "reminder_sent_at": null,
    "notes": null,
    "contact": { "id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f", "name": "Sara", "phone": "966500000000" },
    "created_at": "2026-12-10T09:30:00.000Z",
    "updated_at": "2026-12-10T09:30:00.000Z"
  }
}
```

The list returns `{ "warranties": [ … ], "total": 240, "page": 1, "limit": 100 }` with the same fields. `state` is `active`, `expiring`, `expired` or `void`, computed in the account's time zone.

## Errors

| Status | `error` / `code` |
|---|---|
| `400` | A field is invalid; `field` names it |
| `401` | `Invalid API key` |
| `403` | `plan_feature` (no warranties on the plan), `permission_denied`, `plan_limit` (contact limit reached) |
| `404` | `contact_not_found` |
| `429` | `Too many requests` |

## Examples

```bash
curl -X POST "https://waabek.com/api/v1/warranties" \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"phone":"966500000000","name":"Sara","product_name":"Split AC 18000 BTU","serial_number":"AC18-55K21","purchase_date":"2026-12-01","months":24}'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/warranties?phone=966500000000", {
  headers: { "X-API-Key": process.env.WABEK_API_KEY },
});
const { warranties } = await res.json();
console.log(warranties.map(w => `${w.product_name}: ${w.state} until ${w.expires_on}`));
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/warranties');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_POST           => true,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY'), 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS     => json_encode(['phone' => '966500000000', 'product_name' => 'Split AC 18000 BTU', 'months' => 24]),
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);
echo $data['warranty']['expires_on'] ?? $data['error'];
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/v1/warranties",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={"phone": "966500000000", "product_name": "Split AC 18000 BTU", "months": 24},
    timeout=30,
)
print(resp.json())
```
