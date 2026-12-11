---
title: "Customer portal"
description: "GET/PATCH /api/v1/portal/settings and GET/DELETE /api/v1/portal/sessions — manage the customer portal and sign customers out."
section: api
order: 42
slug: api/portal
---

# Customer portal

```
GET    /api/v1/portal/settings
PATCH  /api/v1/portal/settings
GET    /api/v1/portal/sessions
DELETE /api/v1/portal/sessions
```

Read and change your [customer portal](/docs/guides/customer-portal) settings, list the customers who are signed in, and sign a customer out of the portal (for example when a customer changes their number or asks you to).

> **Note:** The customer portal is available on plans that include it (Pro and Business). Other plans get `403` `plan_feature`.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (PATCH) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` | `contacts:read` |
| `PATCH` / `DELETE` | `contacts:write` |

Team members calling with their dashboard session need the **Customer portal and Chrome extension** section (view for `GET`, edit for writes).

## Get the settings

```
GET /api/v1/portal/settings
```

`200 OK`

```json
{
  "portal": {
    "enabled": true,
    "slug": "my-shop",
    "url": "https://waabek.com/portal/my-shop",
    "business_name": "My Shop",
    "logo_url": "https://example.com/logo.png",
    "brand_color": "#12B5BE",
    "welcome_text": "Track your orders and bookings in one place.",
    "support_phone": "966501234567",
    "support_email": "help@example.com",
    "sections": {
      "orders": true, "invoices": true, "quotes": true, "tickets": true, "appointments": true,
      "warranties": true, "files": true, "loyalty": true, "profile": true
    },
    "allow_ticket_create": true,
    "instance_id": null,
    "session_days": 30,
    "custom_domain": null,
    "default_language": "ar",
    "created_at": "2026-12-11T10:00:00.000Z",
    "updated_at": "2026-12-11T10:00:00.000Z"
  }
}
```

## Change the settings

```
PATCH /api/v1/portal/settings
```

Send only the fields you want to change.

| Field | Type | Required | Description |
|---|---|---|---|
| `enabled` | boolean | No | Portal live. Needs a `slug` |
| `slug` | string | No | Link name: lower-case letters, numbers and dashes, 3–48 characters |
| `business_name` | string | No | Up to 120 characters |
| `logo_url` | string | No | `https://` image link, or `null` |
| `brand_color` | string | No | `#RRGGBB` |
| `welcome_text` | string | No | Up to 600 characters |
| `support_phone` | string | No | Number with country code, or `null` |
| `support_email` | string | No | Email, or `null` |
| `sections` | object | No | `orders`, `invoices`, `quotes`, `tickets`, `appointments`, `warranties`, `files`, `loyalty`, `profile`: `true` / `false`. Missing keys are `true` |
| `allow_ticket_create` | boolean | No | Customers can open new tickets |
| `instance_id` | string | No | WhatsApp number that sends sign-in codes, or `null` for the default connected number |
| `session_days` | integer | No | 1–90 |
| `custom_domain` | string | No | Notes only (see the guide), or `null` |
| `default_language` | string | No | `en`, `ar`, `fr`, `tr` or `null` |

A section is shown to customers only when it is on **and** included in your plan.

`200 OK` — same body as **Get the settings**.

## List signed-in customers

```
GET /api/v1/portal/sessions
GET /api/v1/portal/sessions?phone=966501234567
```

`200 OK`

```json
{
  "sessions": [
    {
      "id": "8d2f6c1a-4b3e-4f5a-9c7d-1e2f3a4b5c6d",
      "contact_id": "c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f",
      "phone": "966501234567",
      "created_at": "2026-12-10T08:15:00.000Z",
      "last_seen_at": "2026-12-11T09:40:00.000Z",
      "expires_at": "2027-01-09T08:15:00.000Z"
    }
  ]
}
```

## Sign a customer out

```
DELETE /api/v1/portal/sessions?phone=966501234567
DELETE /api/v1/portal/sessions?contact_id=c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f
```

Ends every portal session of that customer. `revoked` is how many sessions ended.

`200 OK`

```json
{ "revoked": 2 }
```

## Errors

| Status | `code` | When |
|---|---|---|
| `400` | `invalid` | A field is invalid (`errors` lists `field` and `code`) |
| `400` | `slug_required` | `enabled: true` without a `slug` |
| `400` | `invalid_phone` | `phone` is not 8–15 digits |
| `401` | — | `Invalid API key` |
| `403` | `plan_feature` | Your plan does not include the customer portal |
| `403` | `permission_denied` | The key lacks `contacts:read` / `contacts:write` |
| `403` | `member_forbidden` | The team member's role does not allow this |
| `403` | `plan_no_api` | Your plan does not include API access |
| `409` | `slug_taken` | Another account uses this link name |
| `429` | `rate_limited` | Over 100 requests per minute for this key (see `Retry-After`) |
| `503` | `not_migrated` | The portal is not set up on the server yet |

See also [Errors](/docs/api/errors) and [Rate limits](/docs/api/rate-limits).

## Examples

```bash
# Read the portal settings
curl "https://waabek.com/api/v1/portal/settings" \
  -H "X-API-Key: YOUR_API_KEY"

# Turn the portal on with a link name
curl -X PATCH "https://waabek.com/api/v1/portal/settings" \
  -H "X-API-Key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"enabled": true, "slug": "my-shop", "brand_color": "#12B5BE"}'

# Sign one customer out of the portal everywhere
curl -X DELETE "https://waabek.com/api/v1/portal/sessions?phone=966501234567" \
  -H "X-API-Key: YOUR_API_KEY"
```

```javascript
const headers = { "X-API-Key": process.env.WABEK_API_KEY, "Content-Type": "application/json" };

const { portal } = await fetch("https://waabek.com/api/v1/portal/settings", { headers }).then(r => r.json());
console.log(portal.url);

await fetch("https://waabek.com/api/v1/portal/settings", {
  method: "PATCH",
  headers,
  body: JSON.stringify({ sections: { quotes: false } }),
});
```

```php
<?php
$ch = curl_init("https://waabek.com/api/v1/portal/sessions?phone=966501234567");
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => "DELETE",
  CURLOPT_HTTPHEADER => ["X-API-Key: " . getenv("WABEK_API_KEY")],
  CURLOPT_RETURNTRANSFER => true,
]);
echo curl_exec($ch);
```

```python
import os, requests

headers = {"X-API-Key": os.environ["WABEK_API_KEY"]}
r = requests.get("https://waabek.com/api/v1/portal/sessions", headers=headers)
print(r.json()["sessions"])
```
