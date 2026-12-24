---
title: "Email marketing"
description: "GET /api/v1/email-marketing/campaigns, audience, suppressions and POST /api/v1/email-marketing/send — read campaign stats, manage the audience and suppression list, and send one marketing email."
seo_description: "Email marketing API: read campaign stats, manage the audience and the suppression list from your own systems, and send one marketing email."
section: api
order: 18
slug: api/email-marketing
---

# Email marketing

```
GET     /api/v1/email-marketing/campaigns
GET     /api/v1/email-marketing/campaigns/{id}
GET     /api/v1/email-marketing/audience
POST    /api/v1/email-marketing/audience
DELETE  /api/v1/email-marketing/audience
GET     /api/v1/email-marketing/suppressions
POST    /api/v1/email-marketing/suppressions
DELETE  /api/v1/email-marketing/suppressions
POST    /api/v1/email-marketing/send
```

Read your campaigns and their results, keep the audience and the suppression list in sync with your own systems, and send one marketing email to one person through your own email provider. How campaigns work: [Email marketing](/docs/guides/email-marketing).

> **Note:** Email marketing is available on the **Pro** and **Business** plans. Other plans get `403` `plan_feature` (`feature: "allow_email_marketing"`).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST, DELETE with a body) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` campaigns, audience, suppressions | `contacts:read` |
| `POST` / `DELETE` audience, suppressions | `contacts:write` |
| `POST /send` | `send` |

Team members calling with their dashboard session need the **Email marketing** section (view for `GET`, edit for the rest). The usual limit of 100 requests per minute per key applies ([Rate limits](/docs/api/rate-limits)).

## List campaigns

`GET /api/v1/email-marketing/campaigns`

| Query | Type | Required | Description |
|---|---|---|---|
| `status` | string | No | `draft`, `scheduled`, `sending`, `paused_limit`, `sent`, `cancelled` or `failed` |
| `page` | integer | No | Default `1` |
| `limit` | integer | No | 1–100, default `50` |

```json
{
  "campaigns": [
    {
      "id": "9a1c…",
      "name": "December offers",
      "subject": "Our winter sale starts today",
      "status": "sent",
      "language": "en",
      "scheduled_at": "2026-12-01T08:00:00.000Z",
      "started_at": "2026-12-01T08:00:12.000Z",
      "completed_at": "2026-12-01T08:41:03.000Z",
      "total": 4200,
      "last_error": null,
      "created_at": "2026-11-28T10:00:00.000Z",
      "updated_at": "2026-12-01T08:41:03.000Z",
      "stats": { "total": 4200, "queued": 0, "sent": 4180, "delivered": 4141, "failed": 20, "bounced": 39, "complained": 1, "unsubscribed": 12, "opened": 1730, "clicked": 402 }
    }
  ],
  "usage": { "sent_this_month": 5120, "limit": 10000 },
  "pagination": { "page": 1, "limit": 50, "total": 1, "has_more": false }
}
```

`usage.limit` is your plan's monthly allowance (`-1` = unlimited). Single sends made with `POST /send` count toward the same allowance; they are not listed as campaigns.

## Campaign and stats

`GET /api/v1/email-marketing/campaigns/{id}` returns `{ "campaign": { … }, "stats": { … } }`. The campaign also has `preheader`, `from_name` and `audience`.

| Stat | Meaning |
|---|---|
| `total` | Recipients of the campaign |
| `queued` | Not sent yet |
| `sent` | Sent to the provider |
| `delivered` | `sent` minus `bounced` (providers report bounces, not every delivery) |
| `failed` | Could not be sent after the retries |
| `bounced` / `complained` | Reported by your provider (the address is suppressed) |
| `unsubscribed` | Used the unsubscribe link |
| `opened` / `clicked` | Unique recipients who opened / clicked |

## Audience

A campaign's audience is your contacts with a valid email who did not opt out, are not blocked and are not on the suppression list, narrowed by segment, tags, lifecycle stage or RFM bucket. Adding someone to a tag audience means tagging the contact.

### See who an audience reaches

`GET /api/v1/email-marketing/audience`

| Query | Type | Required | Description |
|---|---|---|---|
| `type` | string | No | `all` (default), `segment`, `tags`, `lifecycle`, `rfm` |
| `segment_id` | uuid | With `segment` | A saved segment |
| `tags` | string | With `tags` | Comma separated |
| `tag_operator` | string | No | `any` (default) or `all` |
| `stages` | string | With `lifecycle` | Comma separated lifecycle stages |
| `rfm` | string | With `rfm` | Comma separated buckets: `champions`, `loyal`, `potential`, `new`, `at_risk`, `hibernating`, `lost` |
| `page`, `limit` | integer | No | As above |

```json
{
  "audience": { "type": "tags", "tags": ["vip"], "tag_operator": "any" },
  "members": [{ "contact_id": "c1d2…", "email": "sara@example.com", "name": "Sara" }],
  "pagination": { "page": 1, "limit": 50, "total": 1, "has_more": false }
}
```

### Add a member

`POST /api/v1/email-marketing/audience` — the contact must exist (create it with [`POST /api/v1/contacts`](/docs/api/create-contact)).

| Field | Type | Required | Description |
|---|---|---|---|
| `contact_id` / `email` / `phone` | string | Yes (one) | Finds the contact |
| `email` | string | No | With `contact_id` or `phone`: sets the contact's email |
| `tags` | string[] | No | Tags to add (up to 20) |

```json
{
  "success": true,
  "contact": { "id": "c1d2…", "name": "Sara", "email": "sara@example.com", "tags": ["vip", "newsletter"] },
  "added_tags": ["newsletter"],
  "eligible": true,
  "reasons": []
}
```

`eligible` is `false` when the contact cannot receive marketing email; `reasons` lists `no_email`, `opted_out`, `blocked` or `suppressed`.

### Remove a member

`DELETE /api/v1/email-marketing/audience` with `contact_id`, `email` or `phone` (body or query):

- with `tags`: removes those tags (`"action": "tags_removed"`);
- without `tags`: adds the email address to the suppression list, so it receives no marketing email at all (`"action": "suppressed"`).

## Suppression list

| Request | Body / query | Response |
|---|---|---|
| `GET /api/v1/email-marketing/suppressions` | `reason` (`unsubscribed`, `bounced`, `complained`, `manual`), `email`, `page`, `limit` | `{ suppressions: [{ email, reason, note, campaign_id, created_at }], pagination }` |
| `POST /api/v1/email-marketing/suppressions` | `{ "emails": ["a@example.com"], "note": "CRM sync" }` (array or comma separated, up to 1,000) | `{ success, added, already, invalid }` |
| `DELETE /api/v1/email-marketing/suppressions?email=a@example.com` | | `{ success, removed }` — the address may receive campaigns again |

An address that is already on the list keeps its first reason and is counted in `already`, not in `added`.

## Send one email

`POST /api/v1/email-marketing/send` — permission `send`.

| Field | Type | Required | Description |
|---|---|---|---|
| `to` | string | Yes (or `contact_id`) | Email address |
| `contact_id` | uuid | Yes (or `to`) | Sends to the contact's email |
| `subject` | string | Yes | One line, up to 300 characters |
| `body` | string | Yes | Plain text, up to 5,000 characters; blank lines start new paragraphs |
| `name` | string | No | Recipient name (defaults to the contact's name) |
| `language` | string | No | `en`, `ar`, `fr`, `tr` for the footer (default: your email settings) |

The email goes through your own provider with your branded layout, footer, unsubscribe link and one-click `List-Unsubscribe` headers, and counts toward the monthly allowance shared with campaigns and journeys. It is refused for addresses on the suppression list and for contacts who opted out or are blocked. Bounces and complaints reported by your provider suppress the address, as for campaigns. Single sends are not open / click tracked.

```bash
curl -X POST https://waabek.com/api/v1/email-marketing/send \
  -H "X-API-Key: $WABEK_KEY" -H "Content-Type: application/json" \
  -d '{"to":"sara@example.com","subject":"Your invoice is ready","body":"Hi Sara,\n\nYour December invoice is ready in your account."}'
```

```json
{ "success": true, "id": "5e2b…", "provider_message_id": "0100018c…", "email": "sara@example.com" }
```

## Errors

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid_target` | No `to` / `contact_id` (send), or no `contact_id` / `email` / `phone` (audience) |
| 400 | `invalid_email` / `no_email` | Invalid address, or the contact has no email |
| 400 | `empty` / `too_long` | Missing subject or body, or over the limits |
| 400 | `incomplete_audience` | The audience type needs a segment, tags, stages or buckets |
| 403 | `suppressed` | The address is on the suppression list |
| 403 | `opted_out` | The contact opted out or is blocked |
| 403 | `plan_feature` | Your plan does not include email marketing |
| 404 | `not_found` / `contact_not_found` | Unknown campaign or contact |
| 409 | `not_configured` | Finish the sending settings first (provider, company name, postal address) |
| 429 | `limit` | The monthly marketing email allowance is used up |
| 502 | `provider_error` | Your provider rejected the email (`detail` has its reason) |
