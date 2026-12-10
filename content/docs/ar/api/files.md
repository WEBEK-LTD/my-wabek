---
title: "ملفات العميل"
description: "GET /api/v1/files — عرض الملفات المحفوظة للعميل (المرفوعة، والمستلمة في المحادثة، والعقود الموقّعة)."
section: api
order: 31
slug: api/files
---

# ملفات العميل

```
GET /api/v1/files
```

يعرض الملفات في مكتبة ملفات العميل: المستندات المرفوعة من لوحة التحكم، والوسائط التي أرسلها العميل إليك على واتساب، والعقود الموقّعة. يأتي كل ملف برابط تنزيل صالح لمدة **10 دقائق**.

يتطلب باقة تتضمن **مكتبة ملفات العملاء**. يحتاج المفتاح صلاحية `contacts:read`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |

## معاملات الاستعلام

| المعامل | النوع | الوصف |
|---|---|---|
| `contact_id` | نص (UUID) | معرّف العميل |
| `phone` | نص | رقم العميل بالصيغة الدولية (بدل `contact_id`) |

## الاستجابة

`200 OK` — الأحدث أولًا، حتى 200 ملف.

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

| الحقل | النوع | الوصف |
|---|---|---|
| `category` | نص | `image` أو `document` أو `id` أو `contract` أو `invoice` أو `other` |
| `source` | نص | `upload` أو `chat` (مستلم على واتساب) أو `contract` (عقد موقّع) أو `api` |
| `size_bytes` | عدد صحيح | الحجم؛ `0` للملفات المستلمة في المحادثة |
| `download_url` | نص | رابط مؤقت (10 دقائق). اطلب القائمة مجددًا للحصول على رابط جديد |

## الأخطاء

| الحالة | `error` / `code` |
|---|---|
| `400` | `contact_id or phone required`، `Invalid contact_id`، `Invalid phone` |
| `401` | `Invalid API key` |
| `403` | `plan_feature`، `permission_denied` |
| `404` | `contact_not_found` |
| `429` | `Too many requests` |

## أمثلة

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
