---
title: "WhatsApp Flows"
description: "GET/POST /api/v1/whatsapp-flows — list your flows, send a flow to a customer and read the answers."
seo_description: "List your published WhatsApp Flows, send a booking or quote request flow to a customer and read the answers with /api/v1/whatsapp-flows, from your own system."
section: api
order: 42
slug: api/whatsapp-flows
---

# WhatsApp Flows

```
GET   /api/v1/whatsapp-flows
POST  /api/v1/whatsapp-flows/{id}/send
GET   /api/v1/whatsapp-flows/responses
```

Send the booking and quote request flows you built in **CRM → WhatsApp Flows** from your own system, and read what customers answered. Flows are created and published in the dashboard; the API sends published flows and returns the answers.

> **Note:** WhatsApp Flows are available on the **Pro** and **Business** plans and work only on WhatsApp **Cloud API** numbers. Other plans get `403` `plan_feature`. How to build a flow: [WhatsApp Flows](/docs/guides/whatsapp-flows).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` (list, responses) | `contacts:read` |
| `POST …/send` | `send` |

Keys with full access work for every request. Team members calling with their dashboard session need access to the **Lead capture** section (view for `GET`, edit for sending). See [API key security](/docs/security/api-keys).

## List flows

```
GET /api/v1/whatsapp-flows?status=published&kind=booking
```

| Parameter | Description |
|---|---|
| `status` | Optional: `draft`, `uploaded`, `published`, `deprecated` or `error` |
| `kind` | Optional: `booking` or `quote` |

`200 OK`

```json
{
  "flows": [
    {
      "id": "8d4f2c1a-6b3e-4f7a-9c2d-1e0f3a4b5c6d",
      "kind": "booking",
      "name": "Book a visit",
      "language": "en",
      "status": "published",
      "meta_flow_id": "1029384756",
      "instance_id": "3f2e1d0c-9b8a-4765-8432-10fedcba9876",
      "sends_count": 148,
      "responses_count": 97,
      "published_at": "2026-12-02T09:14:00.000Z",
      "created_at": "2026-11-29T16:40:00.000Z"
    }
  ]
}
```

## Send a flow

```
POST /api/v1/whatsapp-flows/{id}/send
```

```json
{ "phone": "966551230001" }
```

| Field | Description |
|---|---|
| `phone` | WhatsApp number in international format, digits only |
| `contact_id` | Or the id of one of your contacts |

The flow is sent from the number it was published on. WhatsApp allows interactive messages only inside the **24-hour customer service window**: the customer must have written to that number in the last 24 hours.

`201 Created`

```json
{
  "send": {
    "id": "c7b6a5d4-3e2f-4a1b-8c9d-0e1f2a3b4c5d",
    "flow_id": "8d4f2c1a-6b3e-4f7a-9c2d-1e0f3a4b5c6d",
    "contact_id": "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c",
    "phone": "966551230001",
    "status": "sent",
    "wa_message_id": "wamid.HBgMOTY2NTUxMjMwMDAxFQIAERgSQ0E1RjQ3",
    "response": null,
    "result": {},
    "responded_at": null,
    "created_at": "2026-12-11T10:02:41.000Z"
  }
}
```

### Errors

| Status | `code` | Meaning |
|---|---|---|
| `409` | `outside_window` | The customer has not written to this number in the last 24 hours |
| `409` | `not_published` | Publish the flow in the dashboard first |
| `400` | `opted_out` / `blocked` | The customer opted out or is blocked |
| `400` | `sample_contact` | Sample contacts are never messaged |
| `400` | `invalid_phone` | The number is not valid |
| `400` | `not_cloud` / `no_instance` | The flow's number is not a WhatsApp Cloud API number |
| `400` | `no_services` | The booking flow has no active services |
| `403` | `plan_limit` | Your monthly message limit is reached |
| `404` | `contact_not_found` / `not_found` | Unknown contact or flow |
| `502` | `send_failed` | WhatsApp did not accept the message (`error` has Meta's reason) |

## Read answers

```
GET /api/v1/whatsapp-flows/responses?flow_id=…&since=2026-12-01T00:00:00Z&limit=50
```

| Parameter | Description |
|---|---|
| `flow_id` | Optional: one flow |
| `status` | `responded` (default), `sent`, `failed`, or `all` |
| `since` | Optional: ISO date, sends created from then on |
| `limit` | 1–200, default 50 |

`200 OK`

```json
{
  "responses": [
    {
      "id": "c7b6a5d4-3e2f-4a1b-8c9d-0e1f2a3b4c5d",
      "flow_id": "8d4f2c1a-6b3e-4f7a-9c2d-1e0f3a4b5c6d",
      "contact_id": "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c",
      "phone": "966551230001",
      "status": "responded",
      "response": {
        "name": "Noura Al-Qahtani",
        "starts_at": "2026-12-15T07:30:00.000Z",
        "notes": "First visit",
        "raw": { "kind": "booking", "service": "…", "slot": "…", "name": "Noura Al-Qahtani", "notes": "First visit" }
      },
      "result": { "appointment_id": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" },
      "responded_at": "2026-12-11T10:05:12.000Z",
      "created_at": "2026-12-11T10:02:41.000Z"
    }
  ]
}
```

`result` tells you what the answer created:

| Field | When |
|---|---|
| `appointment_id` | Booking flow: the appointment was booked |
| `deal_id` | Quote request: the deal was created |
| `error`, `alternatives` | The answer could not be completed (for example the time was taken; `alternatives` lists the free times sent to the customer) |

Quote request answers contain `product`, `quantity`, `budget`, `deadline`, `notes`, `name`, `email` and `custom` (CRM custom fields by key), depending on the fields the flow asks.
