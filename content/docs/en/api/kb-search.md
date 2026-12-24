---
title: "Search the knowledge base"
description: "GET /api/v1/kb/search — find the articles that answer a question."
seo_description: "Search your knowledge base with GET /api/v1/kb/search and get the articles that answer a question, in Arabic, English, French and Turkish."
section: api
order: 21
slug: api/kb-search
---

# Search the knowledge base

```
GET /api/v1/kb/search?q=…
```

Ranks your published articles for a question, with the same search the chatbot and the AI assistant use. Works in Arabic, English, French and Turkish. Use it to answer customers from your own bot, website search box or app.

Requires a plan that includes the knowledge base (Pro and Business).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |

## Query parameters

| Parameter | Type | Description |
|---|---|---|
| `q` | string | **Required.** The question, up to 1,000 characters |
| `limit` | integer | Results, `1`–`20`. Default `5` |

## Response

`200 OK`

```json
{
  "query": "how long is shipping?",
  "results": [
    {
      "id": "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b",
      "title": "How long does delivery take?",
      "slug": "delivery-times",
      "language": "en",
      "score": 1.829,
      "snippet": "Orders ship within 2 business days. Delivery takes 3–5 days.",
      "public_url": "https://waabek.com/help/acme/delivery-times"
    }
  ]
}
```

| Field | Type | Description |
|---|---|---|
| `results` | array | Best match first; empty when no article matches |
| `results[].score` | number | Relevance (higher is better). Compare scores within one response only |
| `results[].snippet` | string | Plain-text excerpt around the matching words |
| `results[].public_url` | string or null | Address on your public help page, when it is on and the article is public |

## Errors

| Status | `error` / `code` |
|---|---|
| `400` | `invalid_parameter` — `q` is missing |
| `401` | `Invalid API key` |
| `403` | `plan_feature` — your plan does not include the knowledge base |
| `429` | `Too many requests` |
| `500` | `Search failed` |

## Examples

```bash
curl -G "https://waabek.com/api/v1/kb/search" \
  --data-urlencode "q=how long is shipping?" \
  -H "X-API-Key: $WABEK_API_KEY"
```

```javascript
const url = new URL("https://waabek.com/api/v1/kb/search");
url.searchParams.set("q", "how long is shipping?");
const res = await fetch(url, { headers: { "X-API-Key": process.env.WABEK_API_KEY } });
const { results } = await res.json();
console.log(results[0]?.title ?? "No answer");
```

```php
<?php
$query = http_build_query(['q' => 'how long is shipping?', 'limit' => 3]);
$ch = curl_init('https://waabek.com/api/v1/kb/search?' . $query);
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY')],
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);

foreach ($data['results'] ?? [] as $hit) {
    echo $hit['title'] . ' (' . $hit['score'] . ')' . PHP_EOL;
}
```

```python
import os
import requests

resp = requests.get(
    "https://waabek.com/api/v1/kb/search",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    params={"q": "how long is shipping?", "limit": 3},
    timeout=30,
)
resp.raise_for_status()
for hit in resp.json()["results"]:
    print(hit["title"], hit["score"])
```
