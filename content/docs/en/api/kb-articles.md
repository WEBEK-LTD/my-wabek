---
title: "Knowledge base articles"
description: "GET /api/v1/kb/articles — list the published articles of your knowledge base."
seo_description: "List the published articles of your knowledge base with GET /api/v1/kb/articles, to show your FAQs on your own website or app, or sync them to another tool."
section: api
order: 20
slug: api/kb-articles
---

# Knowledge base articles

```
GET /api/v1/kb/articles
```

Returns the **published** articles of your knowledge base, most recently updated first. Drafts are never returned. Use it to show your FAQs in your own website or app, or to sync them to another tool.

Requires a plan that includes the knowledge base (Pro and Business).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |

## Query parameters

| Parameter | Type | Description |
|---|---|---|
| `language` | string | `en`, `ar`, `fr` or `tr` — only articles written in that language |
| `category_id` | string (UUID) | Only articles in that category |
| `updated_since` | string (ISO 8601) | Only articles updated at or after this time (incremental sync) |
| `limit` | integer | Articles per page, `1`–`100`. Default `50` |
| `offset` | integer | Articles to skip. Default `0` |

## Response

`200 OK`

```json
{
  "articles": [
    {
      "id": "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b",
      "title": "How long does delivery take?",
      "slug": "delivery-times",
      "body": "Orders ship within **2 business days**. Delivery takes 3–5 days.",
      "language": "en",
      "tags": ["shipping", "courier"],
      "category": { "id": "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d", "name": "Shipping" },
      "public_url": "https://waabek.com/help/acme/delivery-times",
      "created_at": "2026-11-02T10:00:00.000Z",
      "updated_at": "2026-12-01T08:15:00.000Z"
    }
  ],
  "total": 42,
  "limit": 50,
  "offset": 0
}
```

| Field | Type | Description |
|---|---|---|
| `id` | string (UUID) | Article ID |
| `title` | string | Title |
| `slug` | string | Identifier used in the help page address |
| `body` | string | Answer in Markdown |
| `language` | string | `en`, `ar`, `fr` or `tr` |
| `tags` | string[] | Keywords |
| `category` | object or null | `{ id, name }` of the category |
| `public_url` | string or null | Address on your public help page; `null` when the help page is off or the article is internal |
| `created_at` / `updated_at` | string (ISO 8601) | Created and updated times |
| `total` | integer | Number of articles matching the filters |

## Errors

| Status | `error` / `code` |
|---|---|
| `400` | `invalid_parameter` — a query parameter is not valid |
| `401` | `Invalid API key` |
| `403` | `plan_feature` — your plan does not include the knowledge base |
| `429` | `Too many requests` |
| `500` | `Failed to load articles` |

## Examples

```bash
curl "https://waabek.com/api/v1/kb/articles?language=en&limit=100" \
  -H "X-API-Key: $WABEK_API_KEY"
```

```javascript
const res = await fetch("https://waabek.com/api/v1/kb/articles?limit=100", {
  headers: { "X-API-Key": process.env.WABEK_API_KEY },
});
const { articles, total } = await res.json();
console.log(total, "articles");
for (const a of articles) console.log(a.title, a.public_url);
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/kb/articles?limit=100');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY')],
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);

foreach ($data['articles'] ?? [] as $article) {
    echo $article['title'] . PHP_EOL;
}
```

```python
import os
import requests

resp = requests.get(
    "https://waabek.com/api/v1/kb/articles",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    params={"limit": 100, "updated_since": "2026-12-01T00:00:00Z"},
    timeout=30,
)
resp.raise_for_status()
for article in resp.json()["articles"]:
    print(article["title"], article["updated_at"])
```
