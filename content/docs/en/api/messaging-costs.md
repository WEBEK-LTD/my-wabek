---
title: "Messaging costs"
description: "GET /api/v1/messaging-costs — Meta's cost of each delivered template message, per campaign and contact."
section: api
order: 15
slug: api/messaging-costs
---

# Messaging costs

```
GET /api/v1/messaging-costs
```

Returns the cost of each message Meta billed (or delivered for free), recorded from Meta's delivery receipts. Since 1 July 2025 Meta charges per delivered template message, by category (marketing, utility, authentication) and the recipient's market. Amounts are in **USD** at the rates shown on **Messaging costs** in the dashboard; your Meta invoice is the final amount.

Requires an API key with the **send** permission and a plan that includes **Messaging cost** (Pro and above).

## Query parameters

| Parameter | Type | Description |
|---|---|---|
| `from` | ISO 8601 | Start of the range. Default: 30 days before `to` |
| `to` | ISO 8601 | End of the range. Default: now. At most 31 days after `from` |
| `campaign_id` | UUID | Only this campaign |
| `contact_id` | UUID | Only this contact |
| `limit` | integer | Rows per page, `1`–`1000`. Default `500` |
| `offset` | integer | Rows to skip. Default `0` |

## Response

`200 OK`

```json
{
  "from": "2026-11-10T00:00:00.000Z",
  "to": "2026-12-10T00:00:00.000Z",
  "currency": "USD",
  "total_rows": 1680,
  "limit": 500,
  "offset": 0,
  "page_total": 22.4815,
  "costs": [
    {
      "wa_message_id": "wamid.HBgMOTY2NTAxMjM0NTY3FQIAERgSQ0E2",
      "campaign_id": "9b8a7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d",
      "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
      "instance_id": "3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c",
      "market": "SA",
      "category": "marketing",
      "pricing_type": "regular",
      "billable": true,
      "amount": 0.0455,
      "currency": "USD",
      "created_at": "2026-12-09T18:02:11.000Z"
    }
  ]
}
```

| Field | Type | Description |
|---|---|---|
| `market` | string | Meta pricing market: a country code (`SA`, `AE`, `EG` …) or a region (`REST_OF_MIDDLE_EAST`, `NORTH_AMERICA` …) |
| `category` | string | `marketing`, `utility`, `authentication`, `authentication_international` or `service` |
| `pricing_type` | string or null | From Meta: `regular`, `free_customer_service` or `free_entry_point` |
| `billable` | boolean | `false` when Meta did not charge the message |
| `amount` | number | Cost in USD (0 when not billable) |
| `page_total` | number | Sum of `amount` on this page |

## Errors

| Status | `code` | When |
|---|---|---|
| `400` | `invalid_range` | `from` / `to` span more than 31 days |
| `403` | `plan_feature` | Your plan does not include messaging cost |
| `403` | `permission_denied` | The key lacks the `send` permission |
