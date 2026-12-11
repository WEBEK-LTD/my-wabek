---
title: "Lead forms"
description: "GET/POST /api/v1/lead-forms — list your website forms, read their submissions and send submissions from your own server."
section: api
order: 15
slug: api/lead-forms
---

# Lead forms

```
GET   /api/v1/lead-forms
GET   /api/v1/lead-forms/{id}
GET   /api/v1/lead-forms/{id}/submissions
POST  /api/v1/lead-forms/{id}/submissions
```

Read the website forms you built in **CRM → Website lead capture**, export their submissions, or send a submission from your own backend (for example a form on a site that cannot load the WABEK script). A submission sent through the API is processed exactly like one from the website: contact (source **Form**), tags, custom fields, note, deal, and the WhatsApp welcome message when `consent` is `true`.

> **Note:** Website forms are available from the **Starter** plan. Other plans get `403` `plan_feature`. How to build forms: [Website lead capture](/docs/guides/lead-capture).

`{id}` is the form's `id` (UUID) or its `public_id` (the value in `data-wabek-form`).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` | `contacts:read` |
| `POST` | `contacts:write` (submissions create or update contacts) |

Keys with full access work for every request. Team members calling with their dashboard session need the **Website forms, WhatsApp button, chat widget and WhatsApp Flows** section (view for `GET`, edit for `POST`).

## List forms

```
GET /api/v1/lead-forms?active=true
```

| Query | Description |
|---|---|
| `active` | `true` = active forms only, `false` = paused only. Omit for all |

`200 OK`

```json
{
  "forms": [
    {
      "id": "6f1c2a9e-3b4d-4c5e-8f70-112233445566",
      "public_id": "Hq3ZkP7aLm2Rt9",
      "name": "Free quote — homepage",
      "fields": [
        { "key": "name", "label": "Full name", "type": "text", "required": true, "placeholder": "", "options": [], "map": "name" },
        { "key": "phone", "label": "WhatsApp number", "type": "phone", "required": true, "placeholder": "", "options": [], "map": "phone" },
        { "key": "service", "label": "Service", "type": "select", "required": true, "placeholder": "", "options": ["Deep cleaning", "Office cleaning"], "map": "field:service" },
        { "key": "message", "label": "Anything else?", "type": "textarea", "required": false, "placeholder": "", "options": [], "map": "note" }
      ],
      "create_deal": true,
      "pipeline_id": "0d5e3c1a-8b7f-4e2d-9c6b-5a4f3e2d1c0b",
      "stage_id": null,
      "deal_title": null,
      "tags": ["website"],
      "welcome_enabled": true,
      "welcome_text": "Hi {name}, thanks for your request!",
      "instance_id": "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
      "consent_text": null,
      "submit_label": "Get my quote",
      "success_message": null,
      "redirect_url": null,
      "style": { "color": "#12B5BE", "radius": 12, "theme": "light", "language": "auto" },
      "is_active": true,
      "submissions_count": 128,
      "last_submission_at": "2026-12-11T09:42:10.000Z",
      "created_at": "2026-10-02T08:00:00.000Z",
      "updated_at": "2026-12-01T12:30:00.000Z"
    }
  ]
}
```

Field `type` is one of `text`, `email`, `phone`, `textarea`, `select`, `number`, `date`, `checkbox`. `map` is where the answer is saved: `name`, `phone`, `email`, `note`, `none` (submission only) or `field:<custom field key>`.

## Get a form

```
GET /api/v1/lead-forms/{id}
```

`200 OK` → `{ "form": { … } }` (same object as above). `404` `not_found` when the form does not exist in your account.

## List submissions

```
GET /api/v1/lead-forms/{id}/submissions?limit=50&before=2026-12-01T00:00:00Z
```

| Query | Description |
|---|---|
| `limit` | 1–100, default 50 |
| `before` | ISO date: only submissions created before it. Pass `next_before` from the previous page to continue |

`200 OK`

```json
{
  "submissions": [
    {
      "id": "9e8d7c6b-5a4f-4e3d-2c1b-0a9f8e7d6c5b",
      "form_id": "6f1c2a9e-3b4d-4c5e-8f70-112233445566",
      "contact_id": "3c2b1a09-8f7e-4d6c-5b4a-392817161514",
      "deal_id": "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d",
      "data": { "name": "Layla Mansour", "phone": "971551112233", "service": "Deep cleaning", "message": "Saturday morning if possible" },
      "utm": { "utm_source": "google", "utm_campaign": "spring", "referrer": "www.google.com" },
      "page_url": "https://example.com/",
      "referrer": "https://www.google.com/",
      "consent": true,
      "welcome_status": "sent",
      "created_at": "2026-12-11T09:42:10.000Z"
    }
  ],
  "next_before": null
}
```

`welcome_status`: `none` (no welcome configured), `sent`, `failed` (not delivered) or `skipped` (no consent, number not connected, opted out, or already welcomed in the last 24 hours). `contact_id` is `null` when your plan's contact limit was reached.

## Send a submission

```
POST /api/v1/lead-forms/{id}/submissions
```

```json
{
  "values": {
    "name": "Omar Haddad",
    "phone": "+971 56 222 3344",
    "service": "Office cleaning",
    "message": "Two floors, weekly"
  },
  "consent": false,
  "page_url": "https://example.com/offices?utm_source=newsletter",
  "referrer": "https://mail.example.net/",
  "utm": { "utm_campaign": "december" }
}
```

| Field | Description |
|---|---|
| `values` | Answers by field `key` (strings, numbers, booleans; up to 40 keys). Unknown keys are ignored |
| `consent` | `true` only if the person agreed to receive a WhatsApp message. Default `false` |
| `page_url`, `referrer` | Optional. `utm_*` parameters of `page_url` are read automatically |
| `utm` | Optional `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` (override the ones from `page_url`) |

`201 Created`

```json
{ "submission": { "id": "…", "contact_id": "…", "deal_id": null, "welcome_status": "skipped" } }
```

Phones must include the country code. Values are checked against the form exactly like on the website.

## Export submissions (CSV)

`GET /api/v1/lead-forms/export` — needs `contacts:read`.

| Query | Description |
|---|---|
| `forms` | Optional. Form ids separated by commas (up to 50). Left out: every form of the account |
| `from`, `to` | Optional. Days as `YYYY-MM-DD` (UTC, both included). Up to 366 days per export |
| `format` | Optional. `json` returns `{ "submissions": [...], "truncated": false }` instead of a file |

```bash
curl -H "X-API-Key: $WABEK_KEY" \
  "https://waabek.com/api/v1/lead-forms/export?forms=8c1d…,4f0a…&from=2026-11-01&to=2026-11-30" -o leads.csv
```

`200 OK` with `Content-Type: text/csv` (UTF-8 with BOM, so Excel shows Arabic correctly). Newest first, up to 20,000 rows; when more match, the header `X-Export-Truncated: 1` is set — narrow the dates. `X-Export-Rows` gives the row count.

Columns: `submitted_at`, `form`, `contact_name`, `contact_phone`, `contact_email`, `consent`, `welcome_status`, `page_url`, `referrer`, the `utm_*` keys, one column per form field (labelled with the field's label; fields shared by several forms share one column), then `contact_id`, `deal_id`, `form_id`. Cells that start with `=`, `+`, `-` or `@` get a leading `'` so spreadsheets never run them as formulas.

Errors: `400 invalid_form` / `invalid_date` / `range_too_long` / `too_many_forms`, `404 not_found` (a form id is not in your account).

The dashboard has the same export: **Lead capture → Forms → Export CSV**.

## Errors

| Status | `code` | Meaning |
|---|---|---|
| `400` | `invalid` | The body is not valid JSON of the expected shape |
| `400` | `invalid_fields` | One or more answers are invalid; `fields` lists them, e.g. `{ "phone": "invalid_phone", "service": "not_an_option" }` |
| `401` | — | Missing or invalid API key |
| `403` | `permission_denied` | The key lacks `contacts:read` / `contacts:write` |
| `403` | `plan_feature` | Your plan does not include website forms |
| `404` | `not_found` | No such form in your account |
| `409` | `form_inactive` | The form is paused |
| `429` | `rate_limited` | Too many requests (100 per minute per key) |

Field error codes: `required`, `too_long`, `invalid_email`, `invalid_phone`, `invalid_number`, `invalid_date`, `not_an_option`, `invalid_value`.

## Public endpoints used by the website script

The script `https://waabek.com/embed/wabek.js` talks to `/api/public/site/*` (config, form, submit, event, chat). These endpoints are meant for browsers on your website only: they need no API key, are rate-limited per visitor and only return what visitors need. Use the API above for server-to-server work.
