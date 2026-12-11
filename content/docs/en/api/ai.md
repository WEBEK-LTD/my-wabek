---
title: "AI insights"
description: "GET/POST /api/v1/ai — conversation summaries, sentiment and buying intent, and the AI sales agent's activity log."
section: api
order: 15
slug: api/ai
---

# AI insights

```
GET  /api/v1/ai/summaries
POST /api/v1/ai/summaries
GET  /api/v1/ai/insights
GET  /api/v1/ai/agent-actions
```

Read what the AI learnt from your WhatsApp conversations — summaries with the next step, the customer's mood and buying intent, values found in the chat — and the full log of what the AI sales agent did. How the features work: [AI sales agent and AI insights](/docs/guides/ai-agent).

> **Note:** Each endpoint needs its feature in your plan and switched on for the account: summaries (Starter and above), insights (Pro and above), agent actions (Pro and above). Otherwise you get `403` `plan_feature` or `409` `feature_off`.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` | `contacts:read` |
| `POST` | `contacts:write` |

Team members calling with their dashboard session need access to the **CRM** section. See [API key security](/docs/security/api-keys).

## Find the contact

Every request names the contact with `contact_id` (UUID) or `phone` (international format, digits only, e.g. `966501234567`). Unknown contact → `404` `not_found`.

## Summaries

### List

```
GET /api/v1/ai/summaries?phone=966501234567
```

```json
{
  "summaries": [
    {
      "id": "8c0e…",
      "contact_id": "2b1f…",
      "summary": "Wants a 3-seat sofa in grey for the new flat, budget around 5,000 SAR, delivery to Riyadh.",
      "next_step": "Send the quote for the Oslo sofa with delivery.",
      "key_points": ["budget 5000 SAR", "Riyadh", "grey"],
      "trigger": "manual",
      "message_count": 18,
      "language": "ar",
      "created_at": "2026-12-10T09:12:44Z"
    }
  ]
}
```

At most the 5 latest summaries, newest first. `trigger` is `manual` (dashboard), `auto` (conversation resolved) or `api`.

### Create

```
POST /api/v1/ai/summaries
{ "contact_id": "2b1f…", "lang": "en" }
```

Summarises the conversation now, written in `lang` (`en`, `ar`, `fr`, `tr`…; default English). Returns `201` with `{ "summary": { … } }`. Uses one unit of the monthly summary limit (`429` `quota_exceeded` when it is used up). `422` `no_messages` when the customer has not written yet.

## Insights

```
GET /api/v1/ai/insights?contact_id=2b1f…
```

```json
{
  "contact_id": "2b1f…",
  "insight": {
    "sentiment": "positive",
    "sentiment_score": 0.6,
    "intent": "high",
    "intent_score": 82,
    "reasons": ["asked for the price and delivery date"],
    "language": "ar",
    "analyzed_at": "2026-12-10T09:14:02Z"
  },
  "field_suggestions": [
    { "id": "c71a…", "field_key": "city", "field_label": "City", "value": "Riyadh", "confidence": 0.94, "created_at": "2026-12-10T09:14:02Z" }
  ]
}
```

| Field | Values |
|---|---|
| `sentiment` | `positive`, `neutral`, `negative`, `angry` |
| `intent` | `none`, `low`, `medium`, `high` |
| `field_suggestions` | Values found in the chat that wait for a person to accept them |

`insight` is `null` when the conversation has not been analysed yet. Analysis runs automatically about a minute and a half after the customer's last message.

## Agent actions

```
GET /api/v1/ai/agent-actions?since=2026-12-01T00:00:00Z&kind=book
```

| Parameter | Description |
|---|---|
| `since` | ISO date-time; actions from then on |
| `status` | `done`, `pending_review`, `approved`, `rejected`, `failed`, `skipped`, `expired` |
| `kind` | `reply`, `set_field`, `book`, `send_product`, `send_quote`, `payment_link`, `create_deal`, `advance_deal`, `handoff`, `blocked` |
| `contact_id` | One contact only |
| `limit` | 1–200 (default 100) |

```json
{
  "actions": [
    {
      "id": "f30d…",
      "run_id": "51aa…",
      "instance_id": "9e12…",
      "contact_id": "2b1f…",
      "kind": "book",
      "status": "done",
      "payload": { "type": "book", "service_id": "77c0…", "start": "2026-12-14T09:00:00.000Z" },
      "result": { "appointment_id": "a4e9…", "status": "confirmed", "pay_url": null },
      "reason": null,
      "confidence": 0.91,
      "reply_text": null,
      "error": null,
      "reviewed_by": null,
      "reviewed_at": null,
      "created_at": "2026-12-10T09:15:30Z"
    }
  ]
}
```

Actions of one agent turn share the same `run_id`. A `handoff` carries the reason in `reason` (`explicit_request`, `vip`, `angry`, `low_confidence`, `out_of_scope`, `blocked_topic`, `guardrail`, `model_request`, `injection`, `daily_cap`); a `blocked` action carries the guardrail that stopped it.

## Errors

| Status | Code | Meaning |
|---|---|---|
| 400 | `invalid_fields` | Missing or invalid parameter |
| 401 | — | Invalid API key |
| 403 | `plan_feature` | Your plan does not include this AI feature |
| 404 | `not_found` | Unknown contact |
| 409 | `feature_off` | The feature is switched off for the account |
| 422 | `no_messages` | Nothing to summarise yet |
| 429 | `quota_exceeded` | Monthly limit of the feature reached (or rate limit) |
| 503 | `not_migrated` / `ai_not_configured` | Not available on this server yet |
