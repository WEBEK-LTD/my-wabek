---
title: "Channels"
description: "GET /api/v1/channels/accounts and POST /api/v1/channels/messages — list connected Instagram, Messenger, Telegram, SMS and email accounts and send on them."
section: api
order: 15
slug: api/channels
---

# Channels

```
GET   /api/v1/channels/accounts
POST  /api/v1/channels/messages
```

Send on the channels connected in **CRM → Channels** (Instagram, Messenger, Telegram, SMS, email) with the same rules as the inbox. WhatsApp messages keep using [`/api/v1/send`](/docs/api/send-message).

> **Note:** Channels are available on the **Pro** and **Business** plans. Other plans get `403` `plan_feature`. Setup: [Instagram, Messenger, Telegram, SMS and email in the inbox](/docs/guides/channels).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## List accounts

`GET /api/v1/channels/accounts` — permission `contacts:read`.

```json
{
  "accounts": [
    { "id": "8b9f…", "channel": "telegram", "provider": "telegram", "name": "Support bot", "external_id": "7012345678", "status": "active", "last_inbound_at": "2026-12-10T09:12:00Z", "created_at": "2026-12-01T10:00:00Z" }
  ]
}
```

## Send a message

`POST /api/v1/channels/messages` — permission `send`.

| Field | Type | |
|---|---|---|
| `conversation_id` | uuid | Reply in an existing channel conversation |
| `channel_account_id` + `contact_id` | uuid | Instead of `conversation_id`: SMS / email only — starts or continues the contact's thread (their phone / email) |
| `text` | string | Up to 1,000 (Instagram), 2,000 (Messenger), 4,096 (Telegram), 1,600 (SMS) characters |
| `media_url` | https URL | Optional (not for SMS) |
| `media_type` | `image` \| `video` \| `audio` \| `document` | With `media_url` |

```bash
curl -X POST https://waabek.com/api/v1/channels/messages \
  -H "X-API-Key: $WABEK_KEY" -H "Content-Type: application/json" \
  -d '{"channel_account_id":"8b9f…","contact_id":"c1d2…","text":"Your order has shipped."}'
```

```json
{ "success": true, "id": "4c0e…", "conversation_id": "a7f3…" }
```

## Errors

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid_target` | Neither `conversation_id` nor `channel_account_id` + `contact_id` |
| 400 | `no_identity` | The contact cannot be reached on this channel (Instagram, Messenger and Telegram need the customer to write first) |
| 400 | `too_long` / `no_attachments` / `empty` | Text over the channel's limit, media on SMS, nothing to send |
| 403 | `outside_window` | Instagram / Messenger: more than 7 days since the customer's last message |
| 403 | `opted_out` | SMS to a contact who opted out |
| 403 | `account_disabled` | The channel account is paused |
| 403 | `plan_feature` | Your plan does not include channels |
| 502 | `provider_error` | The channel rejected the message (`detail` has its reason) |

New messages on these channels are also delivered to your outgoing webhooks as `message_received` / `message_sent`, with `channel` and `channel_account_id`.
