---
title: "Customer files"
description: "GET /api/v1/files — list the files kept on a customer (uploads, files received in chat, signed contracts)."
section: api
order: 31
slug: api/files
---

# Customer files

```
GET /api/v1/files
```

Lists the files in a customer's file library: documents uploaded in the dashboard, media the customer sent you on WhatsApp, and signed contracts. Each file comes with a download link valid for **10 minutes**.

Requires a plan with the **customer file library**. A key needs `contacts:read`.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |

## Query parameters

| Parameter | Type | Description |
|---|---|---|
| `contact_id` | string (UUID) | Customer ID |
| `phone` | string | Customer number in international format (instead of `contact_id`) |

## Response

`200 OK` — newest first, up to 200 files.

```json
{
  "files": [
    {
      "id": "7d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d6",
      "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
      "name": "Invoice INV-2041.pdf",
      "mime_type": "application/pdf",
      "size_bytes": 98000,
      "category": "invoice",
      "source": "upload",
      "note": null,
      "created_at": "2026-11-28T10:00:00.000Z",
      "download_url": "https://…/crm-files/…?token=…"
    }
  ]
}
```

| Field | Type | Description |
|---|---|---|
| `category` | string | `image`, `document`, `id`, `contract`, `invoice` or `other` |
| `source` | string | `upload`, `chat` (received on WhatsApp), `contract` (signed contract) or `api` |
| `size_bytes` | integer | Size; `0` for files received in chat |
| `download_url` | string | Temporary link (10 minutes). Request the list again for a fresh one |

## Errors

| Status | `error` / `code` |
|---|---|
| `400` | `contact_id or phone required`, `Invalid contact_id`, `Invalid phone` |
| `401` | `Invalid API key` |
| `403` | `plan_feature`, `permission_denied` |
| `404` | `contact_not_found` |
| `429` | `Too many requests` |

## Examples

```bash
curl "https://waabek.com/api/v1/files?phone=966500000000" \
  -H "X-API-Key: $WABEK_API_KEY"
```

```javascript
const res = await fetch("https://waabek.com/api/v1/files?phone=966500000000", {
  headers: { "X-API-Key": process.env.WABEK_API_KEY },
});
const { files } = await res.json();
for (const f of files) console.log(f.category, f.name, f.download_url);
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/files?phone=966500000000');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY')],
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);
foreach ($data['files'] ?? [] as $file) {
    echo $file['name'] . PHP_EOL;
}
```

```python
import os
import requests

resp = requests.get(
    "https://waabek.com/api/v1/files",
    params={"phone": "966500000000"},
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    timeout=30,
)
for f in resp.json().get("files", []):
    print(f["name"], f["download_url"])
```
