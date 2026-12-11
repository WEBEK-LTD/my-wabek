---
title: "Phone calls and AI videos"
description: "GET /api/v1/voice/calls — AI phone bot calls with summary and transcript. GET/POST /api/v1/ai-videos — create a personalised video for a customer and follow its status."
section: api
order: 42
slug: api/voice-video
---

# Phone calls and AI videos

```
GET   /api/v1/voice/calls
GET   /api/v1/voice/calls/{id}
GET   /api/v1/ai-videos
POST  /api/v1/ai-videos
GET   /api/v1/ai-videos/{id}
```

Read the calls answered by the AI phone bot (summary, what was agreed, transcript, recording link), and create a personalised video for one customer from your own system — for example right after a purchase.

> **Note:** The AI phone bot and personalised videos are on the **Business** plan. Other plans get `403` `plan_feature`. How to set them up: [AI phone bot and personalised videos](/docs/guides/voice-video).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` | `crm:read` |
| `POST` | `crm:write` |

Keys with full access work for every request. Team members calling with their dashboard session need the **AI phone bot, call logs and AI videos** section (view for `GET`, edit for `POST`).

## List calls

`GET /api/v1/voice/calls?from=&to=&outcome=&number_id=&limit=`

| Parameter | Notes |
|---|---|
| `from`, `to` | ISO dates (start time) |
| `outcome` | `answered`, `booked`, `order`, `lead`, `forwarded`, `callback`, `voicemail`, `cap_reached`, `disabled`, `abandoned` |
| `number_id` | one connected number |
| `limit` | 1–200, default 50 (newest first) |

```json
{
  "calls": [{
    "id": "0b6f…", "number_id": "a1c2…", "provider": "twilio", "from": "+201001234567", "to": "+20225551234",
    "contact_id": "7d1e…", "status": "completed", "outcome": "booked", "language": "ar-EG",
    "started_at": "2026-12-14T09:12:03Z", "ended_at": "2026-12-14T09:15:10Z", "duration_seconds": 187, "billable_minutes": 4,
    "summary": "The caller booked a haircut for Tuesday 4 pm.", "agreed": "📅 Haircut — Tue 15 Dec, 16:00",
    "appointment_id": "c9…", "order_id": null, "deal_id": null, "callback_task_id": null,
    "voicemail": false, "has_recording": true, "followup_status": "sent"
  }]
}
```

`status` is `in_progress`, `completed` or `failed`. `summary` and `agreed` are filled about a minute after the call ends.

## One call

`GET /api/v1/voice/calls/{id}` — the same fields plus:

| Field | |
|---|---|
| `transcript` | `[{ "role": "bot" \| "caller" \| "system", "text": "…", "at": "ISO time" }]` |
| `recording_url` | a link valid for **15 minutes**, or `null` (not recorded / not saved yet) |

## Create a personalised video

`POST /api/v1/ai-videos`

```json
{ "template_id": "5e2a…", "phone": "+971501234567", "name": "Sara", "offer": "20% off this week", "send": true }
```

| Field | |
|---|---|
| `template_id` | a template from **CRM → AI videos → Templates** |
| `phone` | international format; the customer's contact is found or created |
| `name` | used for `{{name}}` / `{{first_name}}` |
| `offer` | optional, `{{offer}}` (default: the template's offer) |
| `send` | `true` = send it on WhatsApp as soon as it is ready |

Response `202`:

```json
{ "video": { "id": "e41b…", "status": "queued", "landing_url": "https://waabek.com/v/Xk3…", "ai_generated": true, "views": 0, … } }
```

Videos are made in the background: `queued` → `rendering` → `ready` → `sent` (or `failed`). Poll `GET /api/v1/ai-videos/{id}` (about every 30 seconds); `views`, `plays`, `cta_clicks` and `first_viewed_at` come from the video page.

## List videos

`GET /api/v1/ai-videos?campaign_id=&status=&limit=` — newest first, `limit` 1–200.

## Errors

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_fields` | `template_id`, `phone` or `name` missing or invalid |
| 403 | `plan_feature` | not on the Business plan |
| 403 | `quota_reached` | the month's video quota (or your own cap) is used up |
| 409 | `video_disabled` | personalised videos are switched off in the dashboard |
| 404 | | unknown id |

See also [Errors](/docs/api/errors) and [Rate limits](/docs/api/rate-limits) (100 requests per minute per key).
