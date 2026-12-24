---
title: "Follow-up sequences"
description: "GET/POST/DELETE /api/v1/automation — list follow-up sequences, enroll a contact from your own system, read and stop an enrollment."
section: api
order: 31
slug: api/automation
---

# Follow-up sequences

```
GET    /api/v1/automation/sequences
POST   /api/v1/automation/sequences/{id}/enroll
GET    /api/v1/automation/enrollments/{id}
DELETE /api/v1/automation/enrollments/{id}
```

Put a contact on a follow-up sequence from your website, store or back office — for example right after a quote request — and stop it again when you no longer need it. Enrollments made through the API follow the same rules as the dashboard: steps are sent from your WhatsApp number at their times, and the enrollment stops by itself when the customer replies, books, pays or the deal is won or lost (as set on the sequence).

> **Note:** Follow-up sequences are available on the **Pro** and **Business** plans. Other plans get `403` `plan_feature`. How to build a sequence: [Automation, assignment and team chat](/docs/guides/automation).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` | `contacts:read` |
| `POST` / `DELETE` | `contacts:write` |

Keys with full access work for every request. Team members calling with their dashboard session need access to the **CRM automation** section (view for `GET`, edit for writes). See [API key security](/docs/security/api-keys).

## List sequences

```
GET /api/v1/automation/sequences
```

`200 OK`

```json
{
  "sequences": [
    {
      "id": "8d2f6a1c-3b4e-4f5a-9c8d-7e6f5a4b3c2d",
      "name": "Quote follow-up",
      "description": "Three nudges after a quote, then a call task.",
      "is_active": true,
      "created_at": "2026-12-01T09:12:00.000Z",
      "step_count": 4,
      "active_enrollments": 18
    }
  ]
}
```

## Enroll a contact

```
POST /api/v1/automation/sequences/{id}/enroll
```

| Field | Type | Required | Description |
|---|---|---|---|
| `contact_id` | string (UUID) | One of the two | The contact |
| `phone` | string | One of the two | Customer number with country code (digits). The contact must already exist — create it with [`POST /api/v1/contacts`](/docs/api/create-contact) |
| `deal_id` | string (UUID) | No | Ties the enrollment to a deal: it stops when that deal is won or lost |

```bash
curl -X POST https://waabek.com/api/v1/automation/sequences/8d2f6a1c-3b4e-4f5a-9c8d-7e6f5a4b3c2d/enroll \
  -H "X-API-Key: $WABEK_API_KEY" -H "Content-Type: application/json" \
  -d '{ "phone": "966500000000" }'
```

`201 Created`

```json
{
  "enrollment": {
    "id": "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b",
    "sequence_id": "8d2f6a1c-3b4e-4f5a-9c8d-7e6f5a4b3c2d",
    "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    "deal_id": null,
    "status": "active",
    "next_step": 0,
    "next_run_at": "2026-12-11T10:00:00.000Z",
    "stop_reason": null,
    "enrolled_by": "api",
    "enrolled_at": "2026-12-11T09:00:00.000Z",
    "finished_at": null
  }
}
```

A contact can be in the same sequence only once at a time.

| Status | `code` | Meaning |
|---|---|---|
| `400` | `invalid_fields` | Neither `contact_id` nor `phone` |
| `404` | `not_found` | No such sequence in your account |
| `404` | `contact_not_found` | No contact with this id or phone number |
| `409` | `already_enrolled` | The contact is already active in this sequence |
| `409` | `opted_out` | The contact opted out of messages or is blocked |
| `409` | `inactive` / `no_steps` | The sequence is paused or has no steps |

## Read an enrollment

```
GET /api/v1/automation/enrollments/{id}
```

`200 OK` — the enrollment and the outcome of each step so far:

```json
{
  "enrollment": { "id": "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b", "status": "stopped", "stop_reason": "reply", "next_step": 2, "...": "..." },
  "history": [
    { "step_id": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "status": "sent", "error": null, "created_at": "2026-12-11T10:00:04.000Z" },
    { "step_id": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "status": "replied", "error": null, "created_at": "2026-12-11T13:41:10.000Z" }
  ]
}
```

| Field | Values |
|---|---|
| `status` | `active`, `completed`, `stopped`, `failed` |
| `stop_reason` | `reply`, `booking`, `payment`, `deal_won`, `deal_lost`, `manual`, `api`, `opted_out`, `contact_gone` |
| `history[].status` | `sent`, `failed` (with `error`, e.g. `outside_window` when the 24-hour window was closed and the step has no template), `task` (a task step), `replied` (the customer answered after this step) |

## Stop an enrollment

```
DELETE /api/v1/automation/enrollments/{id}
```

Stops an active enrollment (`stop_reason` `api`) and returns it like **Read an enrollment**. Stopping one that already ended changes nothing.

## WhatsApp window and templates

Text and media steps are sent as normal messages while the customer's 24-hour window is open. Outside it, numbers on the WhatsApp Cloud API can only send an approved template: give the step a template (with one body variable, or the variables you list) and it is used automatically; without one the step is recorded as `failed` with `outside_window` and the sequence moves on. WhatsApp Web numbers have no window.

## Automation rule webhooks

Automation rules can call your own HTTPS endpoint (action **Call a webhook**). Each call is a `POST` with JSON:

```json
{
  "event": "crm.automation",
  "rule": { "id": "…", "name": "Sync won deals to ERP", "trigger": "deal_won" },
  "fired_at": "2026-12-11T09:00:00.000Z",
  "deal": { "id": "…", "title": "…", "value": 12500, "currency": "SAR", "status": "won", "...": "..." },
  "contact": { "id": "…", "phone": "966500000000", "name": "…", "...": "..." },
  "task": null
}
```

Headers: `X-WABEK-Event: crm.automation`, `X-WABEK-Delivery` (unique id), `X-WABEK-Timestamp` (Unix seconds) and `X-WABEK-Signature: sha256=<hex>` — the HMAC-SHA256 of `timestamp + "." + body` with the rule's signing secret (shown in the rule editor). Answer with a `2xx` within 6 seconds; the outcome appears in the rule's execution log.
