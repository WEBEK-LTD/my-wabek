---
title: "Governance: consent and audit"
description: "GET/POST /api/v1/governance/consent and GET /api/v1/governance/audit — record opt-ins from your website, read the consent log and the audit trail."
section: api
order: 15
slug: api/governance
---

# Governance: consent and audit

```
GET   /api/v1/governance/consent
POST  /api/v1/governance/consent
GET   /api/v1/governance/audit
```

Record the consent your website or app collects (a sign-up checkbox, a checkout opt-in), read a customer's consent history for Saudi PDPL / Turkish KVKK / Egypt PDPL evidence, and read the audit trail from your own tools. How it works in the dashboard: [Governance, privacy and security](/docs/guides/governance).

> **Note:** The consent log is on the **Starter**, **Pro** and **Business** plans (`allow_privacy_center`); the audit trail too (`allow_audit_log`). Other plans get `403` `plan_feature`.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## Permissions

| Request | Key permission |
|---|---|
| `GET /consent` | `contacts:read` |
| `POST /consent` | `contacts:write` |
| `GET /audit` | `crm:read`, and the key must have been created by the account owner |

Keys with full access work for every request. Team members calling with their dashboard session need the **Audit trail, consent log and data requests** section (view for `GET`, edit for `POST`).

## Record consent

`POST /api/v1/governance/consent`

| Field | Type | |
|---|---|---|
| `phone` | string | Required. International format, digits only or with `+` |
| `status` | `granted` \| `withdrawn` | Required |
| `channel` | `whatsapp` \| `sms` \| `email` \| `web` \| `in_person` \| `phone_call` \| `import` \| `api` | Default `web` |
| `purpose` | `marketing` \| `service` \| `transactional` \| `profiling` \| `all` | Default `marketing` |
| `source` | string (≤ 200) | Where it was collected, e.g. `Checkout page` |
| `text_shown` | string (≤ 2000) | The exact wording the customer agreed to. Default: the account's consent text |
| `law` | `sa_pdpl` \| `tr_kvkk` \| `eg_pdpl` \| `gdpr` \| `other` | Default: the first law chosen in the dashboard |
| `evidence` | object (≤ 4 KB) | Anything you want kept with it (form id, page URL…) |

```bash
curl -X POST https://waabek.com/api/v1/governance/consent \
  -H "X-API-Key: wbk_..." -H "Content-Type: application/json" \
  -d '{"phone":"966501234567","status":"granted","channel":"web","source":"Checkout page","text_shown":"I agree to receive order updates and offers on WhatsApp.","law":"sa_pdpl"}'
```

```json
{ "id": "6f1c9a52-0d7e-4a7f-9c41-2b8f0e3d5a10", "opted_out": false }
```

The entry is linked to the contact with that phone number when it exists. For the purposes `marketing` and `all`, `withdrawn` also unsubscribes the contact (a new number is saved as an unsubscribed contact) and `granted` subscribes it again, unless the customer unsubscribed with STOP or the opt-out was set another way. `opted_out` is the state afterwards. The log is append-only: to record a withdrawal, post a new entry with `"status": "withdrawn"`.

## Read the consent log

`GET /api/v1/governance/consent?phone=966501234567`

| Query | |
|---|---|
| `phone` | Digits (partial match, ≥ 4) |
| `contact_id` | Contact id |
| `status` | `granted` \| `withdrawn` |
| `channel` | One of the channels above |
| `from`, `to` | `YYYY-MM-DD`, in the account's time zone |
| `limit`, `offset` | ≤ 200, default 50 |

```json
{
  "records": [
    { "id": "…", "contact_id": "…", "phone": "966501234567", "status": "granted", "channel": "web", "purpose": "marketing",
      "source": "Checkout page", "text_shown": "I agree to …", "law": "sa_pdpl", "created_at": "2026-12-11T09:30:00Z" }
  ],
  "total": 1, "limit": 50, "offset": 0
}
```

Newest first. Opt-out keywords on WhatsApp and the opt-out switch in the dashboard appear here too.

## Read the audit trail

`GET /api/v1/governance/audit?entity_type=deal&from=2026-12-01`

| Query | |
|---|---|
| `entity_type` | `deal`, `pipeline`, `contact`, `task`, `ticket`, `order`, `appointment`, `portal`, `api_key`, `marketplace_app`, `settings`, `permissions`, `team`, `export`, `privacy`, `consent`, `security`, `session`, `backup`, `retention`, `recycle_bin`, `workspace` |
| `action` | `create`, `update`, `delete`, `restore`, `export`, `erase`, `anonymise`, `grant`, `withdraw`, `enable`, `disable`, `revoke`, `login`, `switch`, `invite`, `accept`, `download` |
| `actor_id` | Who did it (user id) |
| `entity_id` | One record |
| `from`, `to` | `YYYY-MM-DD`, in the account's time zone |
| `limit`, `offset` | ≤ 200, default 50 |

```json
{
  "events": [
    { "id": "…", "created_at": "2026-12-11T10:02:11Z", "actor_id": "…", "actor_label": "sara@example.com", "via": "dashboard",
      "action": "update", "entity_type": "deal", "entity_id": "…", "summary": "stage_id, value",
      "before": { "value": 1200 }, "after": { "value": 1500 } }
  ],
  "total": 1, "limit": 50, "offset": 0
}
```

`via` is `dashboard`, `api`, `mobile`, `system` or `agency`. Passwords, keys and tokens are never stored in `before` / `after`.

## Record access and the CRM API

When the account limits what team members see (CRM → Record access), the CRM endpoints — `/api/v1/crm/deals`, `/api/v1/crm/tasks`, `/api/v1/crm/contacts/{id}`, `/api/v1/tickets` — and every other endpoint that returns or changes customer data apply the same rule to **keys created by a team member** and to dashboard sessions of members: they only list and open the records that member may see; other records answer `404 not_found`. Keys created by the owner are not affected.

## IP allow-list

If the owner turned on the account's IP allow-list **and** chose *Also apply to API keys*, calls from other addresses are refused with `401 Invalid API key`.

## Errors

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_phone`, `invalid_status`, `invalid_channel`, `invalid_purpose`, `invalid_law`, `invalid_evidence` | Bad field |
| 401 | `unauthorized` | Missing / invalid key |
| 403 | `permission_denied` | The key lacks the permission |
| 403 | `member_forbidden` | Team role, or a member's key reading the audit trail |
| 403 | `plan_feature` | Plan does not include it |
| 429 | `rate_limited` | 100 requests / minute per key |
