---
title: "Zapier and Make apps"
description: "REST-hook triggers and actions for Zapier and Make: new contact, deal stage changed, order paid, ticket created, appointment booked, and creating contacts, deals, tasks and messages."
seo_description: "Connect WABEK to Zapier or Make without code: start from a new contact, paid order or ticket, and create deals and tasks or send WhatsApp messages."
section: integrations
order: 6
slug: integrations/zapier-make
---

# Zapier and Make apps

Connect WABEK to Zapier or Make without code. Your Zaps and scenarios start when something happens in WABEK (a **trigger**) and can create contacts, deals and tasks or send WhatsApp messages (an **action**).

> **Note:** Zapier and Make are available on the **Pro** and **Business** plans. Other plans get `403` `plan_feature`. For hand-made webhooks see [Zapier, Make and webhooks](/docs/integrations/zapier-webhooks).

## 1. Create an API key

Settings → **API keys** → New key. Give it:

| Permission | Needed for |
|---|---|
| `hooks` — *Zapier & Make: triggers* | every trigger and the connection test |
| `contacts:write` | Create or update contact |
| `crm:write` | Create deal, Create task |
| `send` | Send WhatsApp message |

Keys created before this permission existed and limited to some permissions must be edited to add `hooks`. Keys with full access already have it.

## 2. Add WABEK in Zapier or Make

Paste the key when asked. If your account uses its own domain, change the address (default `https://waabek.com`). Your active Zaps and scenarios appear in **Integrations → Zapier, Make & Sheets**, where you can pause or remove them.

## Triggers

| Event | When | Notes |
|---|---|---|
| `contact_created` | A contact is added | |
| `message_received` | A customer sends a WhatsApp message | |
| `message_sent` | A message is sent from WABEK | |
| `opt_out` / `opt_in` | A contact unsubscribes / subscribes again | |
| `deal.created`, `deal.stage_changed`, `deal.won`, `deal.lost` | CRM deals | needs the CRM API on the plan |
| `order.paid` | An order is fully paid | commerce |
| `ticket.created` | A support ticket is opened | support desk |
| `appointment.booked` | An appointment is booked | appointments |

## REST hooks API

All endpoints take `X-API-Key: <key>` (or `Authorization: Bearer <key>`).

```
GET    /api/v1/hooks/me
GET    /api/v1/hooks/catalog
GET    /api/v1/hooks/samples?event=<event>&limit=3
GET    /api/v1/hooks
POST   /api/v1/hooks
DELETE /api/v1/hooks/{id}
```

### Subscribe

```bash
curl -X POST https://waabek.com/api/v1/hooks \
  -H "X-API-Key: $WABEK_KEY" -H "Content-Type: application/json" \
  -d '{ "event": "order.paid", "target_url": "https://hooks.zapier.com/hooks/standard/123/abc", "source": "zapier" }'
```

```json
{ "id": "9b0f…", "event": "order.paid", "target_url": "https://hooks.zapier.com/…", "source": "zapier", "created_at": "2026-12-11T10:00:00Z", "secret": "whsec_…" }
```

`target_url` must be a public `https` address. Subscribing the same URL to the same event twice returns the existing subscription. At most 100 subscriptions per account.

### Deliveries

```
POST <target_url>
X-WABEK-Event: order.paid
X-WABEK-Signature: sha256=<HMAC-SHA256(secret, `${timestamp}.${body}`)>

{ "event": "order.paid", "created_at": "…", "data": { "order": { "id": "…", "number": 1042, "total": 250, "currency": "SAR", … } } }
```

Failed deliveries are retried with backoff (1 min → 3 h, 6 attempts); a URL that fails 25 times in a row is paused.

### Samples

`GET /api/v1/hooks/samples?event=deal.won` returns your latest real records in a flat shape (nested objects become `parent__child`), newest first. Zapier and Make use it to show sample data; you can also use it for polling.

### Unsubscribe

`DELETE /api/v1/hooks/{id}` → `{ "deleted": true }`. Only subscriptions made through the API can be removed this way; webhooks you created on the Integrations page are not affected.

## Actions

Actions call the regular public API, with the same rules (plan limits, opt-outs):

| Action | Endpoint |
|---|---|
| Create or update contact | `POST /api/v1/contacts` |
| Create deal | `POST /api/v1/crm/deals` |
| Create task | `POST /api/v1/crm/tasks` |
| Send WhatsApp message | `POST /api/v1/send` |

## Errors

| Status | `code` | Meaning |
|---|---|---|
| 401 | — | Invalid API key |
| 403 | `permission_denied` | The key lacks the permission named in `required` |
| 403 | `plan_feature` | The plan does not include Zapier & Make |
| 400 | `invalid_event` / `invalid_target_url` | Unknown event / not a public https URL |
| 409 | `too_many_hooks` | 100 subscriptions reached |
