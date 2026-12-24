---
title: "مقالات قاعدة المعرفة"
description: "GET /api/v1/kb/articles — عرض المقالات المنشورة في قاعدة المعرفة."
seo_description: "اعرض مقالات قاعدة المعرفة المنشورة عبر GET /api/v1/kb/articles لتظهر الأسئلة الشائعة في موقعك أو تطبيقك، أو لمزامنتها مع أداة أخرى."
section: api
order: 20
slug: api/kb-articles
---

# مقالات قاعدة المعرفة

```
GET /api/v1/kb/articles
```

يُرجع المقالات **المنشورة** في قاعدة المعرفة، الأحدث تعديلًا أولًا. لا تُرجَع المسودات أبدًا. استخدمه لعرض الأسئلة الشائعة في موقعك أو تطبيقك، أو لمزامنتها مع أداة أخرى.

يتطلب باقة تتضمن قاعدة المعرفة (Pro وBusiness).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |

## معاملات الاستعلام

| المعامل | النوع | الوصف |
|---|---|---|
| `language` | نص | `en` أو `ar` أو `fr` أو `tr`: المقالات المكتوبة بهذه اللغة فقط |
| `category_id` | نص (UUID) | المقالات في هذا التصنيف فقط |
| `updated_since` | نص (ISO 8601) | المقالات المعدَّلة في هذا الوقت أو بعده فقط (مزامنة تدريجية) |
| `limit` | عدد صحيح | عدد المقالات في الصفحة، من `1` إلى `100`. الافتراضي `50` |
| `offset` | عدد صحيح | عدد المقالات التي تُتخطّى. الافتراضي `0` |

## الاستجابة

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

| الحقل | النوع | الوصف |
|---|---|---|
| `id` | نص (UUID) | معرّف المقال |
| `title` | نص | العنوان |
| `slug` | نص | المعرّف المستخدم في عنوان صفحة المساعدة |
| `body` | نص | الإجابة بصيغة Markdown |
| `language` | نص | `en` أو `ar` أو `fr` أو `tr` |
| `tags` | مصفوفة نصوص | الكلمات المفتاحية |
| `category` | كائن أو null | `{ id, name }` للتصنيف |
| `public_url` | نص أو null | العنوان في صفحة المساعدة العامة؛ `null` عندما تكون الصفحة متوقفة أو المقال داخليًا |
| `created_at` / `updated_at` | نص (ISO 8601) | وقت الإنشاء والتعديل |
| `total` | عدد صحيح | عدد المقالات المطابقة لعوامل التصفية |

## الأخطاء

| الحالة | `error` / `code` |
|---|---|
| `400` | `invalid_parameter`: أحد معاملات الاستعلام غير صالح |
| `401` | `Invalid API key` |
| `403` | `plan_feature`: باقتك لا تتضمن قاعدة المعرفة |
| `429` | `Too many requests` |
| `500` | `Failed to load articles` |

## أمثلة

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
