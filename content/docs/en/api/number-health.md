---
title: "Number health"
description: "GET /api/v1/number-health — quality rating, messaging limit and send-rate health of every WhatsApp number."
section: api
order: 14
slug: api/number-health
---

# Number health

```
GET /api/v1/number-health
```

Returns the health of every WhatsApp number on your account: Meta's quality rating and messaging limit for Cloud API numbers, and the send-rate score (0–100) for WhatsApp Web numbers. Values are refreshed every hour and whenever Meta sends a quality or account update.

Requires an API key with the **send** permission and a plan that includes **Number health** (Starter and above).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |

## Response

`200 OK`

```json
{
  "numbers": [
    {
      "instance_id": "3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c",
      "phone_number": "+966501234567",
      "type": "cloud_api",
      "connection_status": "connected",
      "health": "ok",
      "quality_rating": "GREEN",
      "messaging_limit_tier": "TIER_10K",
      "number_status": "CONNECTED",
      "flagged": false,
      "web_score": null,
      "last_checked_at": "2026-12-10T08:17:00.000Z"
    },
    {
      "instance_id": "7c6b5a4f-3e2d-4c1b-9a8f-7e6d5c4b3a2f",
      "phone_number": "+905321234567",
      "type": "wa_web",
      "connection_status": "connected",
      "health": "warning",
      "quality_rating": null,
      "messaging_limit_tier": null,
      "number_status": null,
      "flagged": false,
      "web_score": 68,
      "last_checked_at": "2026-12-10T08:17:00.000Z"
    }
  ]
}
```

| Field | Type | Description |
|---|---|---|
| `instance_id` | string (UUID) | The number's ID (the `instance_id` used by `/api/v1/send`) |
| `type` | string | `cloud_api` or `wa_web` |
| `health` | string | `ok`, `info` (not enough data), `warning`, `critical` or `unknown` |
| `quality_rating` | string or null | Cloud API: `GREEN`, `YELLOW`, `RED` or `UNKNOWN` |
| `messaging_limit_tier` | string or null | Cloud API: unique recipients per 24 h, e.g. `TIER_1K`, `TIER_10K`, `TIER_UNLIMITED` |
| `number_status` | string or null | Cloud API status from Meta, e.g. `CONNECTED`, `FLAGGED`, `RESTRICTED` |
| `flagged` | boolean | Meta flagged the number for low quality |
| `web_score` | integer or null | WhatsApp Web: send-rate health 0–100 from failures, blocks and replies of the last 7 days |
| `last_checked_at` | string or null | Last check (ISO 8601) |

## Errors

| Status | `code` | When |
|---|---|---|
| `401` | — | Missing or invalid key |
| `403` | `plan_feature` | Your plan does not include number health |
| `403` | `permission_denied` | The key lacks the `send` permission |
| `429` | `rate_limited` | More than 100 requests a minute |
