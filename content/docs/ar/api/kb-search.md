---
title: "البحث في قاعدة المعرفة"
description: "GET /api/v1/kb/search — العثور على المقالات التي تجيب عن سؤال."
seo_description: "ابحث في قاعدة المعرفة عبر GET /api/v1/kb/search واحصل على المقالات التي تجيب عن سؤال العميل، بالعربية والإنجليزية والفرنسية والتركية."
section: api
order: 21
slug: api/kb-search
---

# البحث في قاعدة المعرفة

```
GET /api/v1/kb/search?q=…
```

يرتّب المقالات المنشورة حسب صلتها بالسؤال، بالبحث نفسه الذي يستخدمه البوت والمساعد الذكي. يعمل بالعربية والإنجليزية والفرنسية والتركية. استخدمه للإجابة على عملائك من بوتك أو مربع البحث في موقعك أو تطبيقك.

يتطلب باقة تتضمن قاعدة المعرفة (Pro وBusiness).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |

## معاملات الاستعلام

| المعامل | النوع | الوصف |
|---|---|---|
| `q` | نص | **مطلوب.** السؤال، حتى 1000 حرف |
| `limit` | عدد صحيح | عدد النتائج، من `1` إلى `20`. الافتراضي `5` |

## الاستجابة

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

| الحقل | النوع | الوصف |
|---|---|---|
| `results` | مصفوفة | الأنسب أولًا؛ فارغة عندما لا يطابق أي مقال |
| `results[].score` | رقم | درجة الصلة (الأعلى أفضل). قارن الدرجات داخل الاستجابة الواحدة فقط |
| `results[].snippet` | نص | مقتطف نصي حول الكلمات المطابقة |
| `results[].public_url` | نص أو null | العنوان في صفحة المساعدة العامة، عندما تكون مفعّلة والمقال عامًا |

## الأخطاء

| الحالة | `error` / `code` |
|---|---|
| `400` | `invalid_parameter`: المعامل `q` مفقود |
| `401` | `Invalid API key` |
| `403` | `plan_feature`: باقتك لا تتضمن قاعدة المعرفة |
| `429` | `Too many requests` |
| `500` | `Search failed` |

## أمثلة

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
