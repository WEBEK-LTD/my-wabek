---
title: "CRM: deals and pipelines"
description: "GET/POST /api/v1/crm/deals — list, create, move, win or lose deals and read your pipelines from your own systems."
section: api
order: 14
slug: api/crm-deals
---

# CRM: deals and pipelines

```
GET    /api/v1/crm/pipelines
GET    /api/v1/crm/deals
POST   /api/v1/crm/deals
GET    /api/v1/crm/deals/{id}
PATCH  /api/v1/crm/deals/{id}
DELETE /api/v1/crm/deals/{id}
POST   /api/v1/crm/deals/{id}/notes
```

Read and update the deals of your CRM (Dashboard → CRM → Deals) from your own systems: create a deal when an order form is submitted, move it when an invoice is paid, mark it as won or lost, and read your pipelines and stages.

> **Note:** The CRM API and the `deal.*` webhooks need a plan that includes the CRM API (Pro and above). Other plans get `403` with code `crm_api_disabled`.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (for `POST` / `PATCH`) |

Keys with explicit permissions need `crm:read` for `GET` and `crm:write` for everything else (`crm:write` includes `crm:read`). Keys without permissions have full access. See [API keys](/docs/security/api-keys).

## Pipelines

`GET /api/v1/crm/pipelines` returns your pipelines with their ordered stages. Each account always has at least one pipeline; the first one is created automatically.

```json
{
  "pipelines": [
    {
      "id": "0b7f1c52-6a3e-4d0e-9a51-3f2f6c1d9e10",
      "name": "Sales pipeline",
      "currency": "USD",
      "is_default": true,
      "position": 0,
      "stages": [
        { "id": "5c0d2b7e-3a4f-4b8e-8f61-2d9e0c7a1b34", "name": "New lead", "position": 0, "color": "#0EA5E9", "probability": 10 },
        { "id": "9e4a7c21-8b5d-4f3e-a2c6-7d1b0e9f5a62", "name": "Qualified", "position": 1, "color": "#14B8A6", "probability": 25 }
      ]
    }
  ]
}
```

`probability` is the stage's win probability (0–100) used for the weighted forecast.

## The deal object

| Field | Type | Description |
|---|---|---|
| `id` | string | Deal id |
| `title` | string | Deal name (1–200 characters) |
| `value` | number | Amount, up to 2 decimals |
| `currency` | string | ISO 4217 code, for example `USD`, `SAR` |
| `status` | string | `open`, `won` or `lost` |
| `pipeline_id` | string | Pipeline |
| `stage_id` | string | Current stage (a stage of `pipeline_id`) |
| `probability` | number \| null | Win probability override (0–100); `null` = the stage's probability |
| `expected_close_date` | string \| null | `YYYY-MM-DD` |
| `owner_member_id` | string \| null | Account owner or team member who works the deal |
| `contact_id` | string \| null | Contact |
| `conversation_id` | string \| null | Inbox conversation the deal came from |
| `lost_reason` | string \| null | Why it was lost (`status: lost` only) |
| `source` | string | Where it came from: `manual`, `inbox`, `api`, … (deals created through the API default to `api`) |
| `notes` | string \| null | Description |
| `created_at`, `updated_at`, `stage_changed_at`, `closed_at` | string | ISO timestamps (`closed_at` is set when won or lost) |
| `contact` | object \| null | `{ id, name, phone, email }` |
| `owner_member` | object \| null | `{ id, name, email }` |

## List deals

`GET /api/v1/crm/deals`

| Query | Description |
|---|---|
| `pipeline_id`, `stage_id` | Filter by pipeline / stage |
| `status` | `open`, `won`, `lost` or `all` (default `all`) |
| `owner_member_id` | A member id, or `none` for unassigned deals |
| `contact_id`, `conversation_id` | Deals of a contact / conversation |
| `q` | Text contained in the title |
| `created_from`, `created_to` | Creation date range, `YYYY-MM-DD`, in the account's time zone |
| `close_from`, `close_to` | Expected close date range, `YYYY-MM-DD` |
| `sort` | `created_at` (default), `updated_at`, `value`, `expected_close_date`, `position`, `title`, `stage`, `owner`, `probability` |
| `order` | `asc` or `desc` |
| `limit`, `offset` | Page size (1–500, default 100) and offset |

```json
{ "deals": [ { "id": "…", "title": "50 units for Al Noor Store", "value": 1500, "currency": "USD", "status": "open" } ], "total": 1, "limit": 100, "offset": 0 }
```

## Create a deal

`POST /api/v1/crm/deals` → `201 { "deal": { … } }`

| Field | Type | Required | Description |
|---|---|---|---|
| `title` | string | Yes | Deal name |
| `value` | number \| string | No | Amount (default `0`) |
| `currency` | string | No | Default: the pipeline's currency |
| `pipeline_id` | string | No | Default: your default pipeline |
| `stage_id` | string | No | Default: the first stage of the pipeline. Giving only `stage_id` picks its pipeline. |
| `contact_id` | string | No | Contact of the deal |
| `conversation_id` | string | No | Inbox conversation; its contact is used when `contact_id` is missing |
| `owner_member_id` | string | No | Account owner or an active team member |
| `probability` | number | No | 0–100 |
| `expected_close_date` | string | No | `YYYY-MM-DD` |
| `source` | string | No | Up to 40 characters (default `api`) |
| `notes` | string | No | Description, up to 10,000 characters |

Each open deal counts toward your plan's open-deal limit; won and lost deals don't. Fires the `deal.created` webhook.

## Get, update and delete a deal

`GET /api/v1/crm/deals/{id}` → `{ "deal": { … }, "activities": [ … ] }` — `activities` is the deal's timeline, newest first (`type`: `created`, `stage_changed`, `value_changed`, `status_changed`, `owner_changed`, `updated`, `note`).

`PATCH /api/v1/crm/deals/{id}` (`PUT` is accepted too) takes any field of the create request, plus:

| Field | Description |
|---|---|
| `stage_id` | Move the deal to this stage (fires `deal.stage_changed`). With a new `pipeline_id` and no `stage_id`, the deal goes to the first stage of that pipeline. |
| `status` | `won` (fires `deal.won`), `lost` (fires `deal.lost`) or `open` to reopen. Reopening counts toward the open-deal limit again. |
| `lost_reason` | Reason when `status` is `lost` (up to 500 characters) |

Send `null` to clear an optional field. Every change is recorded in the deal's activity timeline.

`DELETE /api/v1/crm/deals/{id}` → `{ "success": true }` deletes the deal and its timeline.

`POST /api/v1/crm/deals/{id}/notes` with `{ "body": "Called, sending the quote today" }` adds a note to the timeline → `201 { "note": { … } }`.

## Errors

Errors have `error` (English text) and `code`.

| Status | `code` | Cause |
|---|---|---|
| `400` | `invalid` | A field is missing or invalid; `fields` lists them, for example `[{"field":"value","code":"invalid"}]` |
| `401` | `unauthorized` | Invalid API key |
| `403` | `crm_api_disabled` / `crm_disabled` | Your plan doesn't include the CRM API / the CRM (`upgrade_required: true`) |
| `403` | `plan_limit_open_deals` | Your plan's open-deal limit is reached (`limit`, `current`) |
| `403` | `permission_denied` | The key lacks `crm:read` / `crm:write` |
| `404` | `not_found` | No such deal in your account |
| `429` | `rate_limited` | More than 100 requests per minute for this key |

## Webhooks

Subscribe to these events in Dashboard → Integrations → [Outgoing webhooks](/docs/api/outgoing-webhooks):

| Event | When | `data` |
|---|---|---|
| `deal.created` | A deal is created (dashboard, inbox or API) | `deal` |
| `deal.stage_changed` | A deal moves to another stage | `deal`, `from_stage` `{id, name}`, `to_stage` `{id, name}` |
| `deal.won` | A deal is marked as won | `deal` |
| `deal.lost` | A deal is marked as lost | `deal`, `lost_reason` |

## Examples

```bash
curl -X POST https://waabek.com/api/v1/crm/deals \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "50 units for Al Noor Store",
    "value": 1500,
    "currency": "USD",
    "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    "expected_close_date": "2027-01-15"
  }'

curl -X PATCH https://waabek.com/api/v1/crm/deals/DEAL_ID \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "status": "won" }'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/crm/deals", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.WABEK_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    title: "50 units for Al Noor Store",
    value: 1500,
    currency: "USD",
    contact_id: "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    expected_close_date: "2027-01-15",
  }),
});
const { deal, error } = await res.json();
console.log(res.ok ? deal.id : error);
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/crm/deals');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'X-API-Key: ' . getenv('WABEK_API_KEY'),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS     => json_encode([
        'title'               => '50 units for Al Noor Store',
        'value'               => 1500,
        'currency'            => 'USD',
        'contact_id'          => 'b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f',
        'expected_close_date' => '2027-01-15',
    ]),
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);

echo $data['deal']['id'] ?? $data['error'];
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/v1/crm/deals",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={
        "title": "50 units for Al Noor Store",
        "value": 1500,
        "currency": "USD",
        "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
        "expected_close_date": "2027-01-15",
    },
    timeout=30,
)
data = resp.json()
print(data["deal"]["id"] if resp.ok else data["error"])
```
