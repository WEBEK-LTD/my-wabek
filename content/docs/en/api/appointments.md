---
title: "Appointments"
description: "GET/POST/PATCH /api/v1/appointments — list services and free times, book, move and cancel appointments."
section: api
order: 14
slug: api/appointments
---

# Appointments

```
GET   /api/v1/appointments/services
GET   /api/v1/appointments/slots
GET   /api/v1/appointments
POST  /api/v1/appointments
GET   /api/v1/appointments/{id}
PATCH /api/v1/appointments/{id}
```

Read your bookable services and their free times, create bookings from your own website or system, and confirm, move or cancel them. Bookings made through the API follow the same rules as the dashboard and the booking page: working hours, time off, buffers, no double booking of a staff member, and the WhatsApp confirmation to the customer.

> **Note:** Appointments are available on the **Pro** and **Business** plans. Other plans get `403` `plan_feature`. How to set up services and staff: [Appointments and bookings](/docs/guides/appointments).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST and PATCH) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` (all endpoints) | `contacts:read` |
| `POST` / `PATCH` | `contacts:write` (bookings create or update the customer's contact) |

Keys with full access work for every request. Team members calling with their dashboard session need access to the **Appointments, queue and events** section (view for `GET`, edit for writes). See [API key security](/docs/security/api-keys).

## Time zones

All timestamps are ISO 8601 in UTC (for example `2026-12-15T07:30:00.000Z`). Free times are computed in your **business time zone** (Appointments → Settings), and `date` parameters are calendar days in that time zone. The `timezone` field of the slots response tells you which one.

## List services

```
GET /api/v1/appointments/services
```

`200 OK`

```json
{
  "services": [
    {
      "id": "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c",
      "name": "Haircut",
      "description": "Wash, cut and styling",
      "duration_min": 45,
      "price": 120,
      "is_public": true,
      "staff": [
        { "id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b", "name": "Lina" }
      ]
    }
  ]
}
```

Only active services are listed. `is_public` is `false` for services hidden from the public booking page (they can still be booked through the API).

## Free times

```
GET /api/v1/appointments/slots
```

| Parameter | Type | Required | Description |
|---|---|---|---|
| `service_id` | string (UUID) | Yes | The service |
| `date` | string `YYYY-MM-DD` | No | First day. Default: today in the business time zone |
| `days` | integer | No | Number of days, `1`–`14`. Default `1` |
| `staff_id` | string (UUID) | No | Only this staff member. Without it, each time goes to the least busy free staff member |

`200 OK`

```json
{
  "timezone": "Asia/Riyadh",
  "days": [
    {
      "date": "2026-12-15",
      "slots": [
        { "start": "2026-12-15T06:00:00.000Z", "staff_id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b" },
        { "start": "2026-12-15T06:15:00.000Z", "staff_id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b" }
      ]
    }
  ]
}
```

Times respect the minimum notice and the booking horizon of your settings. Pass a slot's `start` and `staff_id` to **Create an appointment**.

## List appointments

```
GET /api/v1/appointments
```

| Parameter | Type | Description |
|---|---|---|
| `from` | string (ISO 8601) | Start of the range (by start time). Default: now |
| `to` | string (ISO 8601) | End of the range. Default: `from` + 31 days. At most 62 days after `from` |
| `status` | string | Comma-separated statuses, for example `confirmed,pending` |
| `phone` | string | Customer number (digits with country code) |
| `staff_id` | string (UUID) | One staff member |

Returns up to **500** appointments, earliest first.

```json
{
  "appointments": [
    {
      "id": "c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f",
      "user_id": "0f9e8d7c-6b5a-4f3e-8d2c-1b0a9f8e7d6c",
      "service_id": "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c",
      "staff_id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b",
      "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
      "customer_name": "Sara",
      "customer_phone": "966500000000",
      "customer_email": null,
      "starts_at": "2026-12-15T06:00:00.000Z",
      "ends_at": "2026-12-15T06:45:00.000Z",
      "status": "confirmed",
      "source": "api",
      "notes": null,
      "price": 120,
      "currency": "SAR",
      "deposit_amount": 0,
      "deposit_status": "none",
      "payment_id": null,
      "hold_expires_at": null,
      "customer_confirmed_at": null,
      "reminders_sent": [],
      "risk_score": 25,
      "risk_level": "low",
      "cancelled_at": null,
      "cancel_reason": null,
      "google_event_id": null,
      "created_by": null,
      "created_at": "2026-12-10T09:12:00.000Z",
      "updated_at": "2026-12-10T09:12:00.000Z",
      "manage_url": "https://waabek.com/book/manage/4f1a9c2e7b3d5f6a8c0e1b2d3f4a5c6e7b8d9f0a1c2e"
    }
  ]
}
```

| Field | Type | Description |
|---|---|---|
| `id` | string (UUID) | Appointment ID |
| `service_id` / `staff_id` / `contact_id` | string or null | Service, staff member and contact |
| `customer_name` / `customer_phone` / `customer_email` | string or null | Customer details (phone as digits with country code) |
| `starts_at` / `ends_at` | string (ISO 8601) | Start and end (UTC) |
| `status` | string | See [Statuses](#statuses) |
| `source` | string | `dashboard`, `public` (booking page), `whatsapp`, `api`, `waitlist` |
| `price` / `currency` | number / string | Service price at booking time |
| `deposit_amount` / `deposit_status` | number / string | Deposit asked for; `none`, `pending`, `paid`, `expired`, `refunded` |
| `hold_expires_at` | string or null | When an unpaid deposit hold is released |
| `customer_confirmed_at` | string or null | When the customer confirmed on WhatsApp |
| `reminders_sent` | integer[] | Reminders already sent, in minutes before the start (for example `[1440, 120]`) |
| `risk_score` / `risk_level` | integer / string | No-show risk `0`–`100`; `low`, `medium`, `high` |
| `cancelled_at` / `cancel_reason` | string or null | Cancellation time and reason (`customer`, `api`, `deposit_unpaid`, …) |
| `manage_url` | string | The customer's page to view, move or cancel the appointment |

The response may include additional fields; ignore the ones you do not need.

### Statuses

| Status | Meaning |
|---|---|
| `pending_payment` | Waiting for the deposit; the time is held until `hold_expires_at` |
| `pending` | Waiting for the customer to confirm (high no-show risk) |
| `confirmed` | Confirmed |
| `completed` | Done |
| `cancelled` | Cancelled (the time is free again) |
| `no_show` | The customer did not come |

## Create an appointment

```
POST /api/v1/appointments
```

| Field | Type | Required | Description |
|---|---|---|---|
| `service_id` | string (UUID) | Yes | The service |
| `starts_at` | string (ISO 8601) | Yes | Start time, usually a `start` from **Free times** |
| `phone` | string | Yes | Customer WhatsApp number with country code (7–15 digits) |
| `name` | string | No | Customer name |
| `staff_id` | string (UUID) | No | Staff member. Without it, the least busy free one is chosen |
| `email` | string | No | Customer email |
| `notes` | string | No | Internal notes (up to 2,000 characters) |
| `notify` | boolean | No | `false` = do not send the WhatsApp confirmation. Default `true` |

The customer's contact is found by phone number or created (when your contact limit allows). API bookings are created `confirmed` (or `pending` for a high no-show risk when protection is on); no deposit is asked through the API.

`201 Created`

```json
{
  "appointment": {
    "id": "c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f",
    "status": "confirmed",
    "source": "api",
    "starts_at": "2026-12-15T06:00:00.000Z",
    "ends_at": "2026-12-15T06:45:00.000Z",
    "staff_id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b",
    "manage_url": "https://waabek.com/book/manage/4f1a9c2e7b3d5f6a8c0e1b2d3f4a5c6e7b8d9f0a1c2e"
  }
}
```

The `appointment` object has all the fields of **List appointments**.

## Get an appointment

```
GET /api/v1/appointments/{id}
```

`200 OK` with `{ "appointment": { … } }`, or `404` when the ID is not in your account.

## Update an appointment

```
PATCH /api/v1/appointments/{id}
```

| `action` | Other fields | Effect |
|---|---|---|
| `cancel` | `reason` (optional), `notify` (default `true`) | Cancels, tells the customer, and offers the freed time to the waitlist |
| `reschedule` | `starts_at` (required), `staff_id` (optional), `notify` (default `true`) | Moves the appointment after checking working hours and free time; reminders start again |
| `confirm` | — | Sets `confirmed` |
| `complete` | — | Sets `completed` |
| `no_show` | — | Sets `no_show` (counts towards the customer's no-show risk) |

```json
{ "action": "reschedule", "starts_at": "2026-12-16T08:00:00.000Z" }
```

`200 OK` with `{ "appointment": { … } }`. Cancelling an already cancelled appointment returns it unchanged. `confirm`, `complete` and `no_show` are refused for a cancelled appointment, and `cancel` for one that is already completed or marked no-show (`400` `invalid_status`).

## Errors

| Status | `code` | When |
|---|---|---|
| `400` | `invalid_fields` | A required field is missing or invalid (`fields` lists them) |
| `400` | `invalid_time` | `starts_at` is not a valid time or is in the past |
| `400` | `outside_hours` | The time is outside the staff member's working hours |
| `400` | `invalid_phone` | The phone number is not 7–15 digits |
| `400` | `service_not_found` / `staff_not_found` | Unknown service, or no active staff member offers it |
| `400` | `invalid_status` | The action is not possible in the appointment's status |
| `401` | — | `Invalid API key` |
| `403` | `plan_feature` | Your plan does not include appointments |
| `403` | `permission_denied` | The key lacks `contacts:read` / `contacts:write` |
| `403` | `member_forbidden` | The team member's role does not allow this |
| `403` | `plan_no_api` | Your plan does not include API access |
| `404` | — | Appointment not found |
| `409` | `slot_taken` | The time was booked by someone else — fetch free times again |
| `429` | `rate_limited` | Over 100 requests per minute for this key (see `Retry-After`) |

See also [Errors](/docs/api/errors) and [Rate limits](/docs/api/rate-limits).

## Examples

```bash
# 1. Free times for a service over the next 7 days
curl "https://waabek.com/api/v1/appointments/slots?service_id=5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c&days=7" \
  -H "X-API-Key: $WABEK_API_KEY"

# 2. Book the first one
curl -X POST "https://waabek.com/api/v1/appointments" \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"service_id":"5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c","staff_id":"9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b","starts_at":"2026-12-15T06:00:00.000Z","name":"Sara","phone":"966500000000"}'

# 3. Cancel it
curl -X PATCH "https://waabek.com/api/v1/appointments/c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f" \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"action":"cancel","reason":"Customer called"}'
```

```javascript
const headers = { "X-API-Key": process.env.WABEK_API_KEY, "Content-Type": "application/json" };
const serviceId = "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c";

const slots = await fetch(`https://waabek.com/api/v1/appointments/slots?service_id=${serviceId}&days=7`, { headers }).then(r => r.json());
const first = slots.days.flatMap(d => d.slots)[0];
if (!first) throw new Error("No free time");

const res = await fetch("https://waabek.com/api/v1/appointments", {
  method: "POST",
  headers,
  body: JSON.stringify({ service_id: serviceId, staff_id: first.staff_id, starts_at: first.start, name: "Sara", phone: "966500000000" }),
});
if (res.status === 409) console.log("Taken, pick another time");
else console.log((await res.json()).appointment);
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/appointments');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_POST           => true,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY'), 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS     => json_encode([
        'service_id' => '5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c',
        'starts_at'  => '2026-12-15T06:00:00.000Z',
        'name'       => 'Sara',
        'phone'      => '966500000000',
    ]),
]);
$data = json_decode(curl_exec($ch), true);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

echo $status === 201 ? $data['appointment']['manage_url'] : ($data['code'] ?? 'error');
```

```python
import os
import requests

headers = {"X-API-Key": os.environ["WABEK_API_KEY"]}
service_id = "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c"

slots = requests.get(
    "https://waabek.com/api/v1/appointments/slots",
    headers=headers,
    params={"service_id": service_id, "days": 7},
    timeout=30,
).json()
first = next((s for d in slots["days"] for s in d["slots"]), None)

if first:
    resp = requests.post(
        "https://waabek.com/api/v1/appointments",
        headers=headers,
        json={"service_id": service_id, "staff_id": first["staff_id"], "starts_at": first["start"], "name": "Sara", "phone": "966500000000"},
        timeout=30,
    )
    print(resp.status_code, resp.json())
```
