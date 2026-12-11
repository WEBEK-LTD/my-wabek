---
title: "WhatsApp groups"
description: "GET /api/v1/wa-groups and POST /api/v1/wa-groups/{id}/send — list the WhatsApp groups of your WhatsApp Web numbers and post a message in a group."
section: api
order: 19
slug: api/wa-groups
---

# WhatsApp groups

```
GET   /api/v1/wa-groups
POST  /api/v1/wa-groups/{id}/send
```

List the groups your WhatsApp Web (QR) numbers belong to and post in them from your own systems, with the same rules as the group inbox. Setup and sync: [WhatsApp groups and Channels](/docs/guides/whatsapp-groups).

> **Note:** Groups are included from the **Starter** plan. Other plans get `403` `plan_feature` (`feature: "allow_wa_groups"`). Numbers connected through the Cloud API have no groups.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## Permissions

| Request | Key permission |
|---|---|
| `GET /api/v1/wa-groups` | `contacts:read` |
| `POST /api/v1/wa-groups/{id}/send` | `send` |

Team members calling with their dashboard session need the **Channels** section (view for `GET`, edit for `POST`) and only see the numbers they are allowed to use.

## List groups

`GET /api/v1/wa-groups` — the groups as last synced (press **Sync groups** in **CRM → WhatsApp groups**), most recent activity first.

| Query | Type | Required | Description |
|---|---|---|---|
| `instance_id` | uuid | No | Only this number's groups |
| `include_left` | boolean | No | `1` also lists groups the number left |
| `q` | string | No | Group name contains |
| `page` | integer | No | Default `1` |
| `limit` | integer | No | 1–100, default `50` |

```json
{
  "instances": [{ "id": "b7e0…", "phone_number": "966501234567", "name": "Sales", "status": "connected" }],
  "daily_cap": 200,
  "groups": [
    {
      "id": "3d41…",
      "instance_id": "b7e0…",
      "jid": "120363041234567890@g.us",
      "subject": "VIP customers",
      "description": null,
      "size": 148,
      "is_admin": true,
      "announce": true,
      "can_post": true,
      "left": false,
      "last_message_at": "2026-12-10T18:02:00.000Z",
      "synced_at": "2026-12-10T09:00:00.000Z"
    }
  ],
  "pagination": { "page": 1, "limit": 50, "total": 1, "has_more": false }
}
```

`announce` = only admins may post; `can_post` is `false` when the group is admins-only and your number is not an admin. `daily_cap` is the number of group messages each number may send per day (UTC).

## Send to a group

`POST /api/v1/wa-groups/{id}/send` — `{id}` is the group `id` from the list.

| Field | Type | Required | Description |
|---|---|---|---|
| `text` | string | Yes (or `media_url`) | Up to 4,096 characters; the caption with media |
| `media_url` | https URL | No | Image, video, audio or document to send |
| `media_type` | string | No | `image`, `video`, `audio` or `document` (default) |
| `media_mime_type` | string | No | For example `application/pdf` |
| `media_filename` | string | No | File name shown for documents |

```bash
curl -X POST https://waabek.com/api/v1/wa-groups/3d41…/send \
  -H "X-API-Key: $WABEK_KEY" -H "Content-Type: application/json" \
  -d '{"text":"New arrivals are in store today."}'
```

```json
{ "success": true, "id": "e81f…", "message_id": "3EB0C4…", "group_id": "3d41…" }
```

The message is also saved in the group inbox.

> **Warning:** Posting the same message in many groups quickly can get a WhatsApp Web number restricted. For several groups use **Send to groups** in **CRM → WhatsApp groups**, which serves one group at a time, 8–15 seconds apart.

## Errors

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid_id` | The group id is not a uuid |
| 400 | `text_required` / `text_too_long` / `invalid_media` | Nothing to send, text over 4,096 characters, or a media URL that is not https |
| 403 | `plan_feature` | Your plan does not include WhatsApp groups |
| 404 | `not_found` | Unknown group, or a number you may not use |
| 409 | `not_in_group` | The number left the group |
| 409 | `admins_only` | Only admins may post in this group |
| 409 | `not_connected` / `session_missing` | The number is not connected |
| 429 | `daily_cap` | The number reached its daily group-message cap |
| 502 | `send_failed` | WhatsApp did not accept the message |
