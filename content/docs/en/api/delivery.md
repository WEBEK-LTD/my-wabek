---
title: "Delivery"
description: "GET/POST/PATCH /api/v1/delivery — create deliveries for your orders, assign couriers, follow and update their status."
section: api
order: 15
slug: api/delivery
---

# Delivery

```
GET   /api/v1/delivery/couriers
GET   /api/v1/delivery/jobs
POST  /api/v1/delivery/jobs
GET   /api/v1/delivery/jobs/{id}
PATCH /api/v1/delivery/jobs/{id}
```

Send your orders to your own couriers from your system, assign them to a courier (or automatically by delivery zone), and follow every delivery. Deliveries made through the API follow the same rules as the dashboard: the customer gets the "on the way" WhatsApp message with a live tracking link, proof of delivery is required as set in Delivery → Settings, and the order's status follows the delivery.

> **Note:** Delivery management is available on the **Pro** and **Business** plans. Other plans get `403` `plan_feature`. How to add couriers: [Own delivery](/docs/guides/delivery).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST and PATCH) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` | `crm:read` |
| `POST` / `PATCH` | `crm:write` |

Team members calling with their dashboard session need the **Own delivery** section (view for `GET`, edit for writes).

## Statuses

| Status | Meaning |
|---|---|
| `unassigned` | Waiting for a courier |
| `assigned` | On a courier's route, not picked up yet |
| `picked_up` | The courier has the order |
| `on_the_way` | Driving to the customer (the customer got the live-ETA message) |
| `delivered` | Delivered — proof and cash recorded |
| `failed` | Not delivered; `failure_reason` is one of `no_answer`, `not_home`, `wrong_address`, `refused`, `rescheduled`, `no_cash`, `damaged`, `other` |
| `cancelled` | Cancelled; the order can get a new delivery |

## List couriers

```
GET /api/v1/delivery/couriers
```

```json
{ "couriers": [{ "id": "8f0c…", "name": "Omar", "phone": "201001234567", "vehicle": "Motorbike", "zone_ids": ["2a1b…"], "is_active": true, "last_lat": 30.05, "last_lng": 31.24, "last_seen_at": "2026-12-11T10:12:00.000Z" }] }
```

## List deliveries of a day

```
GET /api/v1/delivery/jobs?date=2026-12-11&status=on_the_way,delivered&courier_id=8f0c…
```

`date` is a calendar day in your delivery time zone (default: today). `status` and `courier_id` are optional.

```json
{
  "date": "2026-12-11",
  "jobs": [{
    "id": "c1d2…", "status": "on_the_way", "order_kind": "commerce", "order_id": "5e6f…", "order_ref": "1042",
    "courier_id": "8f0c…", "route_date": "2026-12-11", "sequence": 3,
    "customer_name": "Sara", "customer_phone": "201112223334", "address_text": "12 Tahrir St", "city": "Cairo", "lat": 30.044, "lng": 31.235,
    "currency": "EGP", "cod_amount": 450, "cash_collected": null, "eta_at": "2026-12-11T12:40:00.000Z",
    "has_photo": false, "has_signature": false, "otp_verified_at": null,
    "links": { "navigate": "https://www.google.com/maps/dir/?api=1&destination=30.044,31.235&travelmode=driving", "call": "tel:+201112223334", "whatsapp": "https://wa.me/201112223334", "track": "https://waabek.com/t/d/9a8b…" }
  }]
}
```

`cod_amount` is the cash the courier collects (what is still unpaid on the order). The address and the amount follow the order until the delivery is handed over; when the order is cancelled, so is the delivery. `route_date` becomes today when a stop of an earlier day is picked up, driven, delivered or reported as failed.

## Create deliveries

```
POST /api/v1/delivery/jobs
```

```json
{ "orders": [{ "kind": "commerce", "id": "5e6f…" }, { "kind": "cod", "id": "7a8b…" }], "courier_id": "auto", "route_date": "2026-12-11" }
```

| Field | |
|---|---|
| `orders` | Up to 100. `kind` is `commerce` (Commerce orders) or `cod` (COD confirmation orders) |
| `courier_id` | A courier id, `"auto"` (by delivery zone, least busy courier) or omitted (unassigned). Anything else is refused: `400` `courier_not_found` |
| `route_date` | Optional day, default today |
| `notes` | Optional note for the courier |

Orders must be confirmed or paid (COD orders: confirmed). An order that already has an open delivery is skipped.

`201 Created` → `{ "created": [Job, …], "skipped": [{ "kind": "commerce", "id": "…", "code": "already_out" }] }`

## Get one delivery

```
GET /api/v1/delivery/jobs/{id}
```

The job plus `events` (timeline) and `photo_url` (short-lived link to the proof photo, when there is one).

## Update a delivery

```
PATCH /api/v1/delivery/jobs/{id}
```

```json
{ "status": "failed", "reason": "no_answer", "note": "Called twice", "notify": true }
```

or `{ "courier_id": "8f0c…", "route_date": "2026-12-12" }` to move it (`null` unassigns). `route_date` alone changes the day and keeps the courier. A wrong value changes nothing.

`delivered` is refused with `409` `proof_missing` (and `missing: ["photo", "otp", "cash"]`) until the required proof and the cash amount are recorded — these are added by the courier from their link or the app. `notify: false` skips the WhatsApp message to the customer.

## Errors

| Status | `code` | |
|---|---|---|
| 400 | `invalid_fields`, `invalid_status`, `reason_required` | |
| 403 | `plan_feature` | Plan without delivery |
| 404 | `not_found`, `courier_not_found` | |
| 409 | `invalid_transition`, `proof_missing`, `conflict`, `final` | |
| 503 | `not_migrated` | Delivery is not set up on the server yet |
