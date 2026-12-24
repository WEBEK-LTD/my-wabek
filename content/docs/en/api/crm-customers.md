---
title: "CRM: customers, tasks and notes"
description: "/api/v1/crm — read and update a customer's lifecycle stage, source, lead score and custom fields, and manage tasks and notes."
section: api
order: 14
slug: api/crm-customers
---

# CRM: customers, tasks and notes

The CRM endpoints let other systems (your shop, website forms, internal tools) work with the same customer data your team sees in **CRM → Customers**.

- Authentication: your API key in `X-API-Key` (or `Authorization: Bearer <key>`), like every `/api/v1` endpoint.
- Key permissions: `contacts:read` for `GET`, `contacts:write` for `POST` / `PATCH` / `DELETE`.
- Plan: the CRM is included from the **Starter** plan. Without it every endpoint answers `403` with `code: "plan_feature"`.
- Rate limit: 100 requests per minute per key (shared with the rest of `/api/v1`).

## Customer profile

```
GET   /api/v1/crm/contacts/{id_or_phone}
PATCH /api/v1/crm/contacts/{id_or_phone}
```

`{id_or_phone}` is the contact ID, or the phone number in international format (digits only, e.g. `966500000000`).

### Response

```json
{
  "contact": {
    "id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    "phone": "966500000000",
    "name": "Sara",
    "email": "sara@example.com",
    "tags": ["vip"],
    "lifecycle_stage": "customer",
    "lifecycle_changed_at": "2026-12-01T10:00:00.000Z",
    "source": "store",
    "source_detail": { "store": "wix", "order_id": "1042" },
    "lead_score": 72,
    "lead_score_updated_at": "2026-12-10T08:00:00.000Z",
    "owner_id": null,
    "fields": { "tier": "Gold", "renewal_date": "2027-01-15" },
    "opted_out": false,
    "is_blocked": false,
    "created_at": "2026-10-01T12:00:00.000Z",
    "updated_at": "2026-12-10T08:00:00.000Z"
  },
  "fields": [
    { "key": "tier", "label": "Tier", "type": "select", "options": ["Gold", "Silver"], "currency": null },
    { "key": "renewal_date", "label": "Renewal date", "type": "date", "options": [], "currency": null }
  ]
}
```

| Field | Description |
|---|---|
| `lifecycle_stage` | `lead`, `qualified`, `customer`, `repeat`, `vip` or `at_risk` |
| `source` | Where the contact first came from: `manual`, `import`, `campaign_link`, `ad`, `form`, `store`, `whatsapp`, `api` or `other` (`null` when unknown) |
| `lead_score` | `0`–`100`, from engagement (Pro plans). See *CRM → Settings* for the rules |
| `fields` | Custom field values (the same values used as `{key}` message variables) |
| `fields[]` (top level) | Definitions of your typed custom fields |

### Update

```json
PATCH /api/v1/crm/contacts/966500000000
{
  "lifecycle_stage": "vip",
  "fields": { "tier": "Gold", "renewal_date": "2027-01-15", "old_field": null },
  "source": "form",
  "source_detail": { "form": "Website contact" }
}
```

| Field | Type | Description |
|---|---|---|
| `lifecycle_stage` | string | New stage. The change is recorded in the customer's history |
| `owner_id` | string or null | A user of your account (owner or team member) responsible for the customer |
| `fields` | object | Values to set; `null` or `""` removes a value. Typed fields are validated: numbers, dates as `YYYY-MM-DD`, one of the options for a select, an `https://` link for files |
| `source`, `source_detail` | string, object | Stored only if the contact has no source yet (first touch wins) |

Errors: `400 invalid_fields` with a `fields` object naming each bad key (`not_a_number`, `not_a_date`, `not_an_option`, `not_a_url`), `404 not_found`.

## Tasks

```
GET    /api/v1/crm/tasks
POST   /api/v1/crm/tasks
GET    /api/v1/crm/tasks/{id}
PATCH  /api/v1/crm/tasks/{id}
DELETE /api/v1/crm/tasks/{id}
```

`GET /api/v1/crm/tasks` filters: `status` (`open`, `done`, `cancelled`), `assignee_id`, `contact_id`, `deal_id`, `due_before` (ISO date-time), `limit` (1–200, default 100), `page` (default 1). Open tasks come earliest-due first. The answer is `{ "tasks": […], "total": 240, "page": 1, "limit": 100 }`.

```json
POST /api/v1/crm/tasks
{
  "title": "Call Sara about the renewal",
  "description": "She asked for the yearly price.",
  "priority": "high",
  "due_at": "2026-12-12T10:00:00Z",
  "remind_at": "2026-12-12T09:30:00Z",
  "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f"
}
```

| Field | Type | Description |
|---|---|---|
| `title` | string | Required, up to 200 characters |
| `priority` | string | `low`, `normal` (default), `high`, `urgent` |
| `due_at` | ISO date-time | Due date |
| `remind_at` | ISO date-time | When to remind the assignee (dashboard, mobile push and email). Defaults to `due_at` when you leave it out; `null` means no reminder |
| `assignee_id` | string | A user of your account. Default: the account owner |
| `contact_id`, `deal_id` | string | Linked customer / deal |

`PATCH` accepts the same fields plus `status`. Setting a new `remind_at` sends the reminder again at that time. When only `due_at` changes, a reminder that was set for the old due time moves with it; one with a time of its own stays, and a task without a reminder stays without.

Response (`201` for create, `200` otherwise):

```json
{
  "task": {
    "id": "5f3c…",
    "title": "Call Sara about the renewal",
    "description": "She asked for the yearly price.",
    "status": "open",
    "priority": "high",
    "due_at": "2026-12-12T10:00:00.000Z",
    "remind_at": "2026-12-12T09:30:00.000Z",
    "assignee_id": "0f9e8d7c-…",
    "contact_id": "b6d8f0c2-…",
    "deal_id": null,
    "conversation_id": null,
    "completed_at": null,
    "created_at": "2026-12-10T08:00:00.000Z",
    "updated_at": "2026-12-10T08:00:00.000Z"
  }
}
```

## Notes

```
GET  /api/v1/crm/notes?contact_id={id}      (or ?deal_id={id})
POST /api/v1/crm/notes
```

```json
POST /api/v1/crm/notes
{ "contact_id": "b6d8f0c2-…", "body": "Prefers WhatsApp after 6 pm." }
```

Notes are internal: customers never see them. To mention a team member write `@[Name](user-id)`; they are notified in the dashboard and on their phone. `GET` returns the newest 100 notes.
