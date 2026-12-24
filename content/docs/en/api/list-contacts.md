---
title: "List contacts"
description: "GET /api/v1/contacts — retrieve the contacts in your account, page by page."
seo_description: "Read the contacts of your WABEK account with GET /api/v1/contacts, page by page, up to 500 a page. Query parameters, response fields and code examples."
section: api
order: 5
slug: api/list-contacts
---

# List contacts

```
GET /api/v1/contacts
```

Returns the contacts in your account, oldest first, one page at a time (**100** per page by default, up to **500**).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |

## Query parameters

| Parameter | Type | Description |
|---|---|---|
| `limit` | integer | Contacts per page, `1`–`500`. Default `100` |
| `cursor` | string | The `pagination.next_cursor` of the previous page. Recommended: stays correct while contacts are being added |
| `page` | integer | Page number (`1`, `2`, …) when you don't use `cursor`. Default `1` |

Send either `cursor` or `page`. To read every contact, request the first page, then keep passing `next_cursor` until `has_more` is `false`.

## Response

`200 OK`

```json
{
  "contacts": [
    {
      "id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
      "user_id": "0f9e8d7c-6b5a-4f3e-8d2c-1b0a9f8e7d6c",
      "phone": "966500000000",
      "name": "Sara",
      "email": "sara@example.com",
      "tags": ["vip", "riyadh"],
      "variables": {},
      "is_blocked": false,
      "opted_out": false,
      "last_seen": "2026-11-15T09:30:00.000Z",
      "created_at": "2026-10-01T12:00:00.000Z",
      "updated_at": "2026-11-15T09:30:00.000Z"
    }
  ],
  "pagination": {
    "limit": 100,
    "has_more": true,
    "next_cursor": "eyJ0IjoiMjAyNi0xMC0wMVQxMjowMDowMC4wMDBaIiwiaWQiOiJiNmQ4ZjBjMi0uLi4ifQ"
  }
}
```

| Field | Type | Description |
|---|---|---|
| `id` | string (UUID) | Contact ID |
| `phone` | string | Phone number as stored |
| `name` | string or null | Name |
| `email` | string or null | Email |
| `tags` | string[] | Tags |
| `variables` | object | Custom fields used as campaign variables |
| `is_blocked` | boolean | Blocked |
| `opted_out` | boolean | Opted out |
| `last_seen` | string or null | Last activity |
| `created_at` / `updated_at` | string (ISO 8601) | Created and updated times |
| `pagination.limit` | integer | Page size used |
| `pagination.page` | integer | Page number (only when you paged with `page`) |
| `pagination.has_more` | boolean | `true` when there are more contacts after this page |
| `pagination.next_cursor` | string or null | Pass it as `cursor` to get the next page; `null` on the last page |

The response may include additional fields; ignore the ones you do not need.

## Errors

| Status | `error` |
|---|---|
| `400` | `Invalid cursor` |
| `401` | `Invalid API key` |
| `429` | `Too many requests` |
| `500` | `Failed to load contacts` |

## Examples

```bash
curl "https://waabek.com/api/v1/contacts?limit=500" \
  -H "X-API-Key: $WABEK_API_KEY"
```

```javascript
// Read every contact, 500 at a time.
const all = [];
let cursor = null;
do {
  const url = new URL("https://waabek.com/api/v1/contacts");
  url.searchParams.set("limit", "500");
  if (cursor) url.searchParams.set("cursor", cursor);
  const res = await fetch(url, { headers: { "X-API-Key": process.env.WABEK_API_KEY } });
  const { contacts, pagination } = await res.json();
  all.push(...contacts);
  cursor = pagination.has_more ? pagination.next_cursor : null;
} while (cursor);
console.log(all.length, "contacts");
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/contacts?limit=500&page=1');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY')],
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);

foreach ($data['contacts'] ?? [] as $contact) {
    echo $contact['phone'] . ' ' . ($contact['name'] ?? '') . PHP_EOL;
}
```

```python
import os
import requests

cursor = None
while True:
    params = {"limit": 500}
    if cursor:
        params["cursor"] = cursor
    resp = requests.get(
        "https://waabek.com/api/v1/contacts",
        headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
        params=params,
        timeout=30,
    )
    resp.raise_for_status()
    data = resp.json()
    for contact in data["contacts"]:
        print(contact["phone"], contact.get("name"))
    if not data["pagination"]["has_more"]:
        break
    cursor = data["pagination"]["next_cursor"]
```
