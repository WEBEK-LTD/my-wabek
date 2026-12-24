---
title: "Support tickets"
description: "GET/POST /api/v1/tickets and GET/PATCH /api/v1/tickets/{id} — create and follow customer support tickets."
section: api
order: 20
slug: api/tickets
---

# Support tickets

```
GET   /api/v1/tickets
POST  /api/v1/tickets
GET   /api/v1/tickets/{id}
PATCH /api/v1/tickets/{id}
```

Create tickets from your own systems (a website form, an order system…) and read or update them. Tickets created here get the SLA targets of your account (Tickets › SLA & settings) and escalate automatically like any other ticket.

Requires the **Business** plan (support tickets) and API access. Keys limited to some permissions need `contacts:read` to read and `contacts:write` to create or update; keys with full access work as they are.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST and PATCH) |

## List tickets

`GET /api/v1/tickets`

| Parameter | Type | Description |
|---|---|---|
| `status` | string | `open`, `pending`, `on_hold`, `resolved` or `closed` |
| `priority` | string | `low`, `normal`, `high` or `urgent` |
| `phone` | string | Only the tickets of the contact with this phone number |
| `contact_id` | string (UUID) | Only the tickets of this contact |
| `limit` | integer | `1`–`100`, default `50` |
| `offset` | integer | Number of tickets to skip, default `0` |

Newest first. The response is `{ "data": [ticket…], "total": 12, "limit": 50, "offset": 0 }`.

## Create a ticket

`POST /api/v1/tickets`

| Field | Type | Description |
|---|---|---|
| `subject` | string, **required** | Up to 200 characters |
| `description` | string | Details, up to 10,000 characters |
| `priority` | string | `low`, `normal` (default), `high` or `urgent` |
| `phone` | string | Phone number of an existing contact (digits with country code) |
| `contact_id` | string (UUID) | Or the contact's ID |
| `category` | string | Name of one of your ticket categories |
| `notify_customer` | boolean | Send WhatsApp status updates to the customer (when turned on in your settings) |
| `tags` | string[] | Up to 20 tags |

```json
{
  "subject": "Order #4821 arrived damaged",
  "description": "The customer sent photos of the box.",
  "priority": "high",
  "phone": "966500000000",
  "category": "Delivery",
  "notify_customer": true
}
```

`201 Created`

```json
{
  "data": {
    "id": "5f0c1e2a-7b3d-4c8e-9a1f-2b3c4d5e6f70",
    "number": 1042,
    "subject": "Order #4821 arrived damaged",
    "description": "The customer sent photos of the box.",
    "status": "open",
    "priority": "high",
    "category": { "id": "a1b2c3d4-0000-4000-8000-000000000001", "name": "Delivery" },
    "contact": { "id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f", "name": "Sara", "phone": "966500000000" },
    "assignee_id": null,
    "source": "api",
    "tags": [],
    "sla": {
      "first_response_due_at": "2026-12-14T10:00:00.000Z",
      "first_response_at": null,
      "resolution_due_at": "2026-12-14T17:00:00.000Z",
      "breached": false,
      "escalation_level": 0
    },
    "resolved_at": null,
    "closed_at": null,
    "created_at": "2026-12-14T09:00:00.000Z",
    "updated_at": "2026-12-14T09:00:00.000Z"
  }
}
```

## Get a ticket

`GET /api/v1/tickets/{id}` — `{id}` is the ticket ID or its number (`1042`). The response adds `events`: the public timeline (replies, status and priority changes, escalations, survey answers). Internal notes are never returned.

## Update a ticket

`PATCH /api/v1/tickets/{id}`

| Field | Type | Description |
|---|---|---|
| `status` | string | New status. `resolved` sends the satisfaction survey when it is turned on |
| `priority` | string | New priority (SLA due dates are recalculated) |
| `comment` | string | Adds a reply to the timeline (counts as the first response) |
| `send_to_customer` | boolean | Also send `comment` to the customer on WhatsApp |

Returns the updated ticket as `{ "data": ticket }`. With `send_to_customer` the answer also says whether the reply reached WhatsApp: `"sent": true`, or `"sent": false` with `send_error` (`outside_window`, `opted_out`, `no_contact`, `no_whatsapp_number`, …). The reply is on the timeline in both cases.

## Errors

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid_subject`, `invalid_phone` | A field is missing or invalid |
| 400 | `invalid_parameter` | Unknown `status`, `priority` or `category`, or a `contact_id` / `phone` that cannot be right; `parameter` names it |
| 401 | — | Invalid API key |
| 403 | `plan_feature` | Your plan does not include support tickets |
| 403 | `permission_denied` | The key lacks `contacts:read` / `contacts:write` |
| 404 | `contact_not_found`, `not_found` | No contact with this phone / no such ticket |
| 429 | `rate_limited` | Too many requests (100 per minute per key) |

## Examples

```bash
curl -X POST https://waabek.com/api/v1/tickets \
  -H "X-API-Key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"subject":"Order #4821 arrived damaged","priority":"high","phone":"966500000000"}'
```

```javascript
const res = await fetch('https://waabek.com/api/v1/tickets?status=open', {
  headers: { 'X-API-Key': 'YOUR_API_KEY' },
})
const { data } = await res.json()
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/tickets/1042');
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => 'PATCH',
  CURLOPT_HTTPHEADER => ['X-API-Key: YOUR_API_KEY', 'Content-Type: application/json'],
  CURLOPT_POSTFIELDS => json_encode(['status' => 'resolved']),
  CURLOPT_RETURNTRANSFER => true,
]);
$ticket = json_decode(curl_exec($ch), true);
```

```python
import requests
r = requests.post(
    "https://waabek.com/api/v1/tickets",
    headers={"X-API-Key": "YOUR_API_KEY"},
    json={"subject": "Order #4821 arrived damaged", "phone": "966500000000"},
)
print(r.json()["data"]["number"])
```
