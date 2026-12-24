---
title: "Imports and migrations"
description: "GET /api/v1/imports, POST /api/v1/imports/{id}/rollback and GET /api/v1/migration/projects — follow contact import batches, undo one, and read the status of a migration project."
seo_description: "Follow contact import batches with the API, roll one back when something went wrong, and read the status of a migration project run by the WABEK team."
section: api
order: 15
slug: api/imports
---

# Imports and migrations

```
GET  /api/v1/imports
POST /api/v1/imports/{id}/rollback
GET  /api/v1/migration/projects
```

Imports are made in the dashboard (**CRM → Import contacts**) or by the WABEK team during a migration. These endpoints let your own systems follow them. See [Move your data to WABEK](/docs/guides/migration).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |

## Permissions

| Request | Key permission |
|---|---|
| `GET /imports` | `contacts:read` |
| `POST /imports/{id}/rollback` | `contacts:write` |
| `GET /migration/projects` | `crm:read` |

Team members calling with their dashboard session need the **Contacts** section (imports) or **Data migration projects** section (projects).

## List import batches

`GET /api/v1/imports?limit=20` (1–100, newest first)

```json
{
  "data": [
    {
      "id": "3f0c…", "source": "pipedrive", "file_name": "Pipedrive", "status": "done", "total_rows": 1840,
      "created": 1702, "updated": 96, "skipped": 42, "invalid": 0, "notes": 0,
      "project_id": null, "created_at": "2026-12-10T09:12:44Z", "finished_at": "2026-12-10T09:13:05Z",
      "rolled_back_at": null, "can_rollback": true
    }
  ]
}
```

`source` is one of `csv`, `xlsx`, `hubspot`, `zoho_crm`, `pipedrive`, `salesforce`, `bitrix24`, `kommo`, `zoho_bigin`, `google_contacts`, `vcard`, `whatsapp_chat`. `status` is `running`, `done`, `failed` or `rolled_back`.

## Roll back a batch

`POST /api/v1/imports/{id}/rollback`

Contacts the batch created are deleted, contacts it changed get their earlier name, email, tags and custom fields back, and notes it added are removed. Contacts used or edited after the import (messages, notes, tasks, deals, orders, files…) are kept (`kept`). Possible within 30 days of the import, also for one that failed half way: what it saved is taken back.

```json
{ "data": { "deleted": 1702, "restored": 96, "notes": 0, "kept": 3, "done": true, "bin_days": 30 } }
```

`done` is `false` when a very large batch needs another call: send the same request again until it is `true`. `bin_days` is how long the deleted contacts can be restored from the recycle bin, or `null` when the plan has no backups.

| Status | `code` | Meaning |
|---|---|---|
| 404 | `not_found` | No such batch in this account |
| 409 | `rollback_already` | Already rolled back |
| 409 | `rollback_expired` | Older than 30 days |
| 409 | `rollback_not_finished` | The import is still running, or it failed before anything was saved. One that was cut off can be rolled back a few minutes later |
| 403 | `plan_feature_required` | The plan has no contact import |

## Migration projects

`GET /api/v1/migration/projects`

```json
{
  "data": [
    {
      "id": "a71e…", "status": "in_progress", "source_crm": "salesforce", "data_size": "10k_50k",
      "record_types": ["contacts", "deals", "notes"], "scheduled_at": "2026-12-14T08:00:00Z",
      "billing": "free_annual", "price": 0, "currency": "USD",
      "checklist": [{ "key": "kickoff_call", "done": true, "done_at": "2026-12-12T10:02:11Z" }],
      "progress": { "done": 4, "total": 8 }, "customer_note": "Deals import tomorrow.",
      "created_at": "2026-12-11T15:20:00Z", "updated_at": "2026-12-13T09:00:00Z", "completed_at": null
    }
  ]
}
```

`status`: `requested`, `scheduled`, `in_progress`, `review`, `done`, `cancelled`. Checklist keys: `kickoff_call`, `source_access`, `export_received`, `field_mapping`, `dry_run`, `import`, `verify_counts`, `customer_signoff`.
