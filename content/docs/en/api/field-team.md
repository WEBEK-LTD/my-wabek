---
title: "Field team"
description: "Visits and map points, challenge leaderboards, business card results and warranty serial lookups — /api/v1/field/*."
section: api
order: 32
slug: api/field-team
---

# Field team API

```
GET   /api/v1/field/visits
POST  /api/v1/field/visits
GET   /api/v1/field/visits/{id}
PATCH /api/v1/field/visits/{id}
POST  /api/v1/field/locations
GET   /api/v1/field/challenges
GET   /api/v1/field/challenges/{id}
GET   /api/v1/field/cards
GET   /api/v1/field/warranty-serials
```

Each endpoint needs the matching plan feature: **Customer map & visits** (visits, locations), **Team challenges**, **Business cards** or **Warranty labels**. A key needs `crm:read` for `GET` and `crm:write` for `POST` / `PATCH` (full-access keys pass).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST / PATCH) |

## Visits

### List

| Query parameter | Type | Description |
|---|---|---|
| `date` | `YYYY-MM-DD` | Planned day |
| `rep_id` | UUID | The rep (team member user ID) |
| `contact_id` | UUID | One customer's visits |
| `status` | string | `planned`, `in_progress`, `done`, `skipped` or `cancelled` |
| `limit` | integer | `1`–`500`, default `100` |

### Plan visits

| Field | Type | Required | Description |
|---|---|---|---|
| `contact_ids` | UUID[] | yes* | Up to 200 customers (*or `contact_id`) |
| `planned_date` | `YYYY-MM-DD` | yes | Day of the visit |
| `rep_id` | UUID | no | Default: the key's account owner |
| `purpose` | string | no | Up to 200 characters |

A customer who already has an open visit with the same rep that day is skipped. Response `201`: `{ "visits": [...], "created": 3 }`.

### Update a visit

`PATCH /api/v1/field/visits/{id}` with any of `status`, `outcome` (`order`, `follow_up`, `no_answer`, `not_interested`, `other`), `notes`, `planned_date`, `route_position`, `rep_id`, `checkin_at`, `checkin_lat`, `checkin_lng`, `checkin_accuracy_m`, `checkout_at`, `checkout_lat`, `checkout_lng`.

Send `base_version` (the `version` you read) to refuse the update when someone changed the visit in between (`409 version_conflict`). A check-in sets the status to `in_progress`, a check-out to `done`. A finished visit is opened again with `status` `planned` or `in_progress` by a key of the owner or an admin.

## Map points

`POST /api/v1/field/locations`

```json
{ "contact_id": "6c0e…", "lat": 24.7136, "lng": 46.6753 }
```

or with an address, which is looked up in the background (`202`, `"status": "pending"`):

```json
{ "contact_id": "6c0e…", "address": "King Fahd Rd, Olaya, Riyadh" }
```

When the customer already has a pin, it stays until the new address has been found; a pin set by hand is not replaced by an address. Coordinates must be a real point (`400 invalid_point`).

## Challenges

`GET /api/v1/field/challenges?status=active` lists challenges with their `phase` (`upcoming`, `live`, `ended`).

`GET /api/v1/field/challenges/{id}` returns the challenge and its leaderboard:

```json
{
  "challenge": { "id": "…", "name": "March sprint", "metric": "deals_won", "mode": "individual", "phase": "live", "prizes": [{ "rank": 1, "text": "Dinner for two" }] },
  "leaderboard": [
    { "key": "…", "member_id": "…", "name": "Sara", "score": 7, "samples": 7, "qualified": true, "rank": 1, "target_hit": false, "progress": 0.7 }
  ],
  "computed_at": "2026-12-11T09:30:00.000Z"
}
```

`rank` is `null` for members without enough data (reply speed needs 5 replies, CSAT 3 answers).

## Business cards

`GET /api/v1/field/cards?days=30` returns each card's `url` and `stats`: `views`, `saves` (vCard downloads), `whatsapp`, `calls`, `emails`, `leads` (customers whose first message came through the card) and `leads_period`.

## Warranty serials

`GET /api/v1/field/warranty-serials?serial=AB-XXXXXXXX-C` returns the serial's `status` (`unused`, `registered`, `void`), scan counts, the batch and the registration page. Unknown serials return `404 serial_unknown`.

## Errors

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid_*` | A field is missing or wrong (`field` names it) |
| 401 | — | Missing or invalid API key |
| 403 | `plan_feature` / `plan_limit` | Your plan does not include it, or the limit is reached |
| 403 | `member_forbidden` / `not_your_visit` | The team member may not do this |
| 404 | `not_found` | Unknown ID |
| 409 | `version_conflict` | The visit changed since `base_version` |
| 429 | — | Rate limit (100 requests per minute per key) |
