---
title: "عرض جهات الاتصال"
description: "GET /api/v1/contacts — استرجاع جهات الاتصال في حسابك صفحةً صفحة."
seo_description: "اقرأ جهات الاتصال في حسابك عبر GET /api/v1/contacts صفحةً صفحة، حتى 500 جهة في الصفحة: معاملات الطلب، وحقول الاستجابة، وأمثلة جاهزة."
section: api
order: 5
slug: api/list-contacts
---

# عرض جهات الاتصال

```
GET /api/v1/contacts
```

يعيد جهات الاتصال في حسابك من الأقدم إلى الأحدث، صفحةً بعد صفحة (**100** جهة في الصفحة افتراضيًا، وحتى **500**).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |

## معاملات الاستعلام

| المعامل | النوع | الوصف |
|---|---|---|
| `limit` | integer | عدد جهات الاتصال في الصفحة، من `1` إلى `500`. الافتراضي `100` |
| `cursor` | string | قيمة `pagination.next_cursor` من الصفحة السابقة. الطريقة الموصى بها: تبقى صحيحة أثناء إضافة جهات جديدة |
| `page` | integer | رقم الصفحة (`1`، `2`، …) إذا لم تستخدم `cursor`. الافتراضي `1` |

أرسل `cursor` أو `page` لا كليهما. لقراءة كل جهات الاتصال: اطلب الصفحة الأولى، ثم مرّر `next_cursor` في كل طلب حتى تصبح `has_more` مساوية لـ `false`.

## الاستجابة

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

| الحقل | النوع | الوصف |
|---|---|---|
| `id` | string (UUID) | معرّف جهة الاتصال |
| `phone` | string | رقم الهاتف كما خُزّن |
| `name` | string أو null | الاسم |
| `email` | string أو null | البريد |
| `tags` | string[] | الوسوم |
| `variables` | object | حقول مخصّصة تُستخدم في متغيرات الحملات |
| `is_blocked` | boolean | محظور |
| `opted_out` | boolean | ألغى اشتراكه |
| `last_seen` | string أو null | آخر نشاط |
| `created_at` / `updated_at` | string (ISO 8601) | تاريخ الإنشاء والتعديل |
| `pagination.limit` | integer | حجم الصفحة المستخدم |
| `pagination.page` | integer | رقم الصفحة (فقط عند استخدام `page`) |
| `pagination.has_more` | boolean | `true` إذا بقيت جهات اتصال بعد هذه الصفحة |
| `pagination.next_cursor` | string أو null | مرّره في `cursor` لجلب الصفحة التالية؛ `null` في الصفحة الأخيرة |

قد تحتوي الاستجابة على حقول إضافية؛ تجاهل ما لا تحتاج إليه.

## الأخطاء

| الحالة | `error` |
|---|---|
| `400` | `Invalid cursor` |
| `401` | `Invalid API key` |
| `429` | `Too many requests` |
| `500` | `Failed to load contacts` |

## أمثلة

```bash
curl "https://waabek.com/api/v1/contacts?limit=500" \
  -H "X-API-Key: $WABEK_API_KEY"
```

```javascript
// قراءة كل جهات الاتصال، 500 في كل طلب.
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
