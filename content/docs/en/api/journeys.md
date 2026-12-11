---
title: "Journeys"
description: "GET/POST /api/v1/journeys — list journeys, send API events that start or move journeys, enrol contacts and read enrolments."
section: api
order: 15
slug: api/journeys
---

# Journeys

```
GET   /api/v1/journeys
POST  /api/v1/journeys/events
GET   /api/v1/journeys/{id}/enrolments
POST  /api/v1/journeys/{id}/enrolments
```

Start journeys from your own systems (an invoice paid in your ERP, a sign-up on your website…), move contacts that a journey is waiting on, and enrol contacts directly. How journeys work: [Customer journeys](/docs/guides/journeys).

> **Note:** Journeys are available on the **Business** plan. Other plans get `403` `plan_feature`.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` | `crm:read` |
| `POST` | `crm:write` |

Team members calling with their dashboard session need the **Journeys, sandbox and landing pages** section (view for `GET`, edit for `POST`).

## List journeys

```
GET /api/v1/journeys
```

`200 OK`

```json
{
  "journeys": [
    {
      "id": "2f7d1c1f-2a11-4c55-9b8d-0b8f6a4e3f0c",
      "name": "Invoice follow-up",
      "status": "active",
      "version": 3,
      "trigger": { "type": "api_event", "event": "invoice.paid" },
      "enrolled": 1840,
      "converted": 386,
      "created_at": "2026-11-02T08:00:00.000Z",
      "updated_at": "2026-12-10T14:12:00.000Z"
    }
  ]
}
```

`status` is `draft`, `active` or `paused` (archived journeys are not listed). `version` is the live version (`null` before the first publish).

## Send an API event

```
POST /api/v1/journeys/events
```

```json
{
  "event": "invoice.paid",
  "phone": "966501234567",
  "data": { "invoice_number": "INV-1042", "amount": 450 }
}
```

| Field | Required | Description |
|---|---|---|
| `event` | yes | Event name: letters, numbers, `.` `_` `:` `-`, up to 64 characters |
| `phone` | one of | The contact's phone number with country code (digits) |
| `contact_id` | one of | The contact's id |
| `data` | no | Up to 30 values (text, number, true/false). Available in messages as `{{trigger.<key>}}` and in branches as *Trigger value* |

The event:

1. Enrols the contact in every **active** journey whose start step is **API event** with this name (subject to each journey's re-entry and limits).
2. Moves the contact on in journeys that are **waiting for this API event**.

`202 Accepted`

```json
{ "ok": true, "contact_id": "0b8f6a4e-3f0c-4c55-9b8d-2f7d1c1f2a11", "enrolled": 1, "moved": 0 }
```

The contact must already exist (`404` `contact_not_found` otherwise) — create it first with [Create contact](/docs/api/create-contact).

## Enrol a contact

```
POST /api/v1/journeys/{id}/enrolments
```

```json
{ "phone": "966501234567", "data": { "plan": "gold" } }
```

`201 Created`

```json
{ "enrolment_id": "8a3e…", "status": "waiting", "contact_id": "0b8f…" }
```

`409` with one of these codes when the contact cannot enter:

| Code | Meaning |
|---|---|
| `enrol_inactive` | The journey is not live (draft, paused or archived) |
| `enrol_reentry` | The contact is already in the journey, or the journey allows one run per contact |
| `enrol_cooldown` | The contact went through it within the re-entry delay |
| `enrol_opted_out` | The contact opted out and the journey skips opted-out contacts |
| `enrol_max_enrolments` / `enrol_max_active` | The journey's contact limits are reached |
| `enrol_month_cap` | Your plan's monthly enrolments are used up |

## List enrolments

```
GET /api/v1/journeys/{id}/enrolments?status=waiting&limit=50
```

`status`: `active`, `waiting`, `completed`, `converted`, `exited`, `failed` or `cancelled`. `limit`: 1–200 (default 50).

```json
{
  "enrolments": [
    { "id": "8a3e…", "version": 3, "contact_id": "0b8f…", "phone": "966501234567", "status": "waiting",
      "current_node": "n7", "wait_until": "2026-12-12T07:00:00.000Z", "entered_at": "2026-12-10T09:30:00.000Z", "finished_at": null }
  ]
}
```

## Webhook step

A journey's **Call webhook** step sends `POST` JSON to your `https://` URL:

```json
{
  "event": "journey.step",
  "journey_id": "2f7d…",
  "enrolment_id": "8a3e…",
  "node_id": "n9",
  "sent_at": "2026-12-11T10:00:00.000Z",
  "contact": { "id": "0b8f…", "phone": "966501234567", "name": "Sara", "email": null, "tags": ["vip"], "lifecycle_stage": "customer", "fields": { "city": "Riyadh" } },
  "trigger": { "invoice_number": "INV-1042" }
}
```

Headers: `X-Wabek-Timestamp` (Unix seconds) and `X-Wabek-Signature` = hex `HMAC-SHA256(secret, timestamp + "." + raw body)`. The secret is in **CRM → Journeys → Settings → All journeys**. Answer with any `2xx` within 8 seconds; other answers count as a failed step (the journey continues).
