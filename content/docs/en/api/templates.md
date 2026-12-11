---
title: "Industry templates"
description: "GET/POST/DELETE /api/v1/templates — list the industry template packs, preview, apply and uninstall them."
section: api
order: 15
slug: api/templates
---

# Industry templates

```
GET    /api/v1/templates
GET    /api/v1/templates/{id}
POST   /api/v1/templates/{id}
DELETE /api/v1/templates/{id}
```

List the ready-made industry setups, preview exactly what one would add to the account, apply it and uninstall it. The behaviour is the same as **CRM → Industry templates** in the dashboard — see [Quick setup and industry templates](/docs/guides/setup-and-templates).

Template ids: `real_estate`, `clinic`, `education`, `restaurant`, `car_dealer`, `gym`, `online_store`, `agency`, `salon`.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST) |

## Permissions

| Request | Key permission |
|---|---|
| `GET` | `contacts:read` |
| `POST` / `DELETE` | `contacts:write` |

Team members calling with their dashboard session can read; applying and uninstalling needs the account owner or a team admin. Plans without industry templates get `403` `plan_feature`.

## List templates

`GET /api/v1/templates?lang=en` (`lang`: `en`, `ar`, `fr` or `tr`)

```json
{
  "templates": [
    {
      "id": "real_estate",
      "name": "Real estate",
      "description": "Track buyers and tenants …",
      "counts": { "pipelines": 1, "stages": 6, "fields": 5, "tags": 4, "quick_replies": 3, "message_templates": 2, "automations": 2, "services": 2, "articles": 2 },
      "install": { "pack_id": "real_estate", "status": "installed", "language": "en", "installed_at": "2026-12-11T09:12:00Z", "uninstalled_at": null }
    }
  ]
}
```

`install` is `null` when the template was never applied.

## Preview

`GET /api/v1/templates/{id}?lang=ar`

Nothing is written. Each item has an `action`:

| `action` | Meaning |
|---|---|
| `create` | Will be created |
| `installed` | Already installed by this template |
| `adopt` | Something with the same name already exists; it is kept as is |
| `store` | Kept with the template (tags, message template drafts, automations when the plan has no automation) |
| `skip` | Not in the plan (`reason`: `plan_feature`) or a plan limit is reached (`reason`: `plan_limit`); `feature` names the plan column |

```json
{
  "template": { "id": "real_estate", "name": "العقارات" },
  "items": [
    { "kind": "pipeline", "key": "sales", "label": "صفقات العقارات", "action": "create" },
    { "kind": "field", "key": "budget", "label": "الميزانية", "action": "adopt", "refId": "8b0f…" },
    { "kind": "appointment_service", "key": "viewing", "label": "معاينة عقار", "action": "skip", "reason": "plan_feature", "feature": "allow_appointments" }
  ],
  "summary": { "create": 14, "installed": 0, "adopt": 1, "store": 6, "skip": 2 },
  "install": null
}
```

`kind` is one of `pipeline`, `field`, `lifecycle`, `tag`, `quick_reply`, `message_template`, `automation`, `automation_preset`, `appointment_service`, `kb_article`.

## Apply

`POST /api/v1/templates/{id}` with `{ "lang": "en" }`

Idempotent: applying again creates only what is missing. Automations are created paused and help articles as drafts. The response lists every item with its `result` (`created`, `installed`, `adopted`, `stored`, `skipped` or `failed`) and a `summary` with the counts.

## Uninstall

`DELETE /api/v1/templates/{id}`

Removes only what the template created and is still unused and unchanged; everything else is kept.

```json
{
  "removed": [{ "kind": "quick_reply", "key": "qualify" }],
  "kept": [{ "kind": "pipeline", "key": "sales", "reason": "in_use" }]
}
```

`reason`: `in_use` (deals, values, appointments, or an automation that ran or is on), `changed` (you edited it), `existing` (it was already in the account before), `last_pipeline` (an account keeps at least one pipeline).

## Errors

| Status | `code` | When |
|---|---|---|
| 401 | — | Missing or invalid key |
| 403 | `plan_feature` | The plan has no industry templates |
| 403 | `member_forbidden` | A team member without the right role |
| 404 | `not_found` | Unknown template id |
| 404 | `not_installed` | Uninstall of a template that is not installed |
| 503 | `not_migrated` | The feature is not set up on the server yet |
