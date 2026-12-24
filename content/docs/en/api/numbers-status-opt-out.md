---
title: "Numbers, message status and opt-out"
description: "GET /api/v1/instances, GET /api/v1/message-status and POST /api/v1/contacts-opt-out — list your numbers, check a sent message, and record an opt-out."
seo_title: "Numbers, status and opt-out"
section: api
order: 5
slug: api/numbers-status-opt-out
---

# Numbers, message status and opt-out

Three small endpoints that go with [Send a message](/docs/api/send-message). They need a plan with API access and the usual `X-API-Key` header.

## List your numbers

```
GET /api/v1/instances
```

Permission `send`. Use an `id` from the answer as `instance_id` when you send. Oldest number first.

```json
{
  "instances": [
    {
      "id": "3f1c2a7e-0000-4000-8000-000000000000",
      "display_name": "Shop",
      "phone_number": "966500000000",
      "status": "connected",
      "instance_type": "cloud_api",
      "is_default": true,
      "created_at": "2026-11-16T10:00:00.000Z"
    }
  ]
}
```

`instance_type` is `cloud_api` or `wa_web`. Only a number with `status` `connected` can send.

## Status of a message

```
GET /api/v1/message-status?id=wamid.HBgMOTY2NTAwMDAwMDAw…
```

Permission `send`. `id` is the `message_id` you received when you sent the message, or the `messageId` of a [verification code](/docs/api/send-otp).

```json
{ "id": "wamid.HBgMOTY2NTAwMDAwMDAw…", "status": "delivered", "error": null }
```

`status` goes from `sent` to `delivered` and `read`, or becomes `failed` with the reason in `error`. To be told about changes instead of asking, subscribe to the `message_status` [outgoing webhook](/docs/api/outgoing-webhooks).

## Opt a customer out or in

```
POST /api/v1/contacts-opt-out
```

Permission `contacts:write`. For example when a customer clears the WhatsApp box at your checkout.

| Field | Type | Required | Description |
|---|---|---|---|
| `phone` | string | Yes | Number with country code |
| `opted_out` | boolean | No | `true` (default) opts out, `false` opts in again |

```json
{ "success": true, "opted_out": true }
```

A number that is not one of your contacts yet is added, so that the opt-out is kept. The `opt_out` / `opt_in` webhook fires only when something changed.

## Errors

| Status | `error` or `code` | Meaning |
|---|---|---|
| `400` | `id required`, `phone required`, `invalid_phone` | A value is missing or wrong |
| `401` | `Invalid API key` | Invalid key |
| `403` | `plan_no_api`, `permission_denied`, `plan_limit` | No API access, missing permission, or contact limit reached |
| `404` | `Message not found` | No sent message with this ID in your account |
| `429` | `rate_limited` | Request limit exceeded |

## Example

```bash
curl -X POST https://waabek.com/api/v1/contacts-opt-out \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "phone": "966500000000", "opted_out": true }'
```
