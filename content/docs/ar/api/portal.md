---
title: "بوابة العملاء"
description: "GET/PATCH /api/v1/portal/settings و GET/DELETE /api/v1/portal/sessions — إدارة بوابة العملاء وإخراج العملاء منها."
section: api
order: 42
slug: api/portal
---

# بوابة العملاء

```
GET    /api/v1/portal/settings
PATCH  /api/v1/portal/settings
GET    /api/v1/portal/sessions
DELETE /api/v1/portal/sessions
```

اقرأ إعدادات [بوابة العملاء](/docs/guides/customer-portal) وغيّرها، واعرض العملاء المسجّلين حاليًا، وأخرج عميلًا من البوابة (مثلًا عندما يغيّر رقمه أو يطلب ذلك).

> **ملاحظة:** بوابة العملاء متاحة في الباقات التي تشملها (Pro وBusiness). الباقات الأخرى تحصل على `403` `plan_feature`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (PATCH) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` | `contacts:read` |
| `PATCH` / `DELETE` | `contacts:write` |

يحتاج أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم إلى قسم **بوابة العملاء وإضافة Chrome** (عرض لـ `GET`، وتعديل للكتابة).

## قراءة الإعدادات

```
GET /api/v1/portal/settings
```

`200 OK`

```json
{
  "portal": {
    "enabled": true,
    "slug": "my-shop",
    "url": "https://waabek.com/portal/my-shop",
    "business_name": "My Shop",
    "logo_url": "https://example.com/logo.png",
    "brand_color": "#12B5BE",
    "welcome_text": "Track your orders and bookings in one place.",
    "support_phone": "966501234567",
    "support_email": "help@example.com",
    "sections": {
      "orders": true, "invoices": true, "quotes": true, "tickets": true, "appointments": true,
      "warranties": true, "files": true, "loyalty": true, "profile": true
    },
    "allow_ticket_create": true,
    "instance_id": null,
    "session_days": 30,
    "custom_domain": null,
    "default_language": "ar",
    "created_at": "2026-12-11T10:00:00.000Z",
    "updated_at": "2026-12-11T10:00:00.000Z"
  }
}
```

## تغيير الإعدادات

```
PATCH /api/v1/portal/settings
```

أرسل الحقول التي تريد تغييرها فقط.

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `enabled` | boolean | لا | تفعيل البوابة. يتطلب `slug` |
| `slug` | string | لا | اسم الرابط: أحرف إنجليزية صغيرة وأرقام وشرطات، من 3 إلى 48 |
| `business_name` | string | لا | حتى 120 حرفًا |
| `logo_url` | string | لا | رابط صورة `https://` أو `null` |
| `brand_color` | string | لا | `#RRGGBB` |
| `welcome_text` | string | لا | حتى 600 حرف |
| `support_phone` | string | لا | رقم مع رمز الدولة أو `null` |
| `support_email` | string | لا | بريد إلكتروني أو `null` |
| `sections` | object | لا | `orders` و`invoices` و`quotes` و`tickets` و`appointments` و`warranties` و`files` و`loyalty` و`profile`: `true` / `false`. المفاتيح الغائبة تعني `true` |
| `allow_ticket_create` | boolean | لا | يستطيع العملاء فتح تذاكر جديدة |
| `instance_id` | string | لا | رقم واتساب الذي يرسل رموز الدخول، أو `null` للرقم المتصل الافتراضي |
| `session_days` | integer | لا | من 1 إلى 90 |
| `custom_domain` | string | لا | ملاحظات فقط (راجع الدليل) أو `null` |
| `default_language` | string | لا | `en` أو `ar` أو `fr` أو `tr` أو `null` |

لا يظهر القسم للعملاء إلا إذا كان مفعّلًا **و**ضمن باقتك.

`200 OK` — نفس محتوى **قراءة الإعدادات**.

## العملاء المسجّلون

```
GET /api/v1/portal/sessions
GET /api/v1/portal/sessions?phone=966501234567
```

`200 OK`

```json
{
  "sessions": [
    {
      "id": "8d2f6c1a-4b3e-4f5a-9c7d-1e2f3a4b5c6d",
      "contact_id": "c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f",
      "phone": "966501234567",
      "created_at": "2026-12-10T08:15:00.000Z",
      "last_seen_at": "2026-12-11T09:40:00.000Z",
      "expires_at": "2027-01-09T08:15:00.000Z"
    }
  ]
}
```

## إخراج عميل

```
DELETE /api/v1/portal/sessions?phone=966501234567
DELETE /api/v1/portal/sessions?contact_id=c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f
```

ينهي كل جلسات البوابة لهذا العميل. `revoked` عدد الجلسات التي انتهت.

`200 OK`

```json
{ "revoked": 2 }
```

## الأخطاء

| الحالة | `code` | متى |
|---|---|---|
| `400` | `invalid` | حقل غير صحيح (`errors` يذكر `field` و`code`) |
| `400` | `slug_required` | `enabled: true` دون `slug` |
| `400` | `invalid_phone` | `phone` ليس من 8 إلى 15 رقمًا |
| `401` | — | `Invalid API key` |
| `403` | `plan_feature` | باقتك لا تشمل بوابة العملاء |
| `403` | `permission_denied` | المفتاح لا يملك `contacts:read` / `contacts:write` |
| `403` | `member_forbidden` | دور عضو الفريق لا يسمح بذلك |
| `403` | `plan_no_api` | باقتك لا تشمل الوصول إلى الواجهة البرمجية |
| `409` | `slug_taken` | حساب آخر يستخدم اسم الرابط هذا |
| `429` | `rate_limited` | أكثر من 100 طلب في الدقيقة لهذا المفتاح (راجع `Retry-After`) |
| `503` | `not_migrated` | البوابة غير مجهّزة على الخادم بعد |

راجع أيضًا [الأخطاء](/docs/api/errors) و[حدود الطلبات](/docs/api/rate-limits).

## أمثلة

```bash
# Read the portal settings
curl "https://waabek.com/api/v1/portal/settings" \
  -H "X-API-Key: YOUR_API_KEY"

# Turn the portal on with a link name
curl -X PATCH "https://waabek.com/api/v1/portal/settings" \
  -H "X-API-Key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"enabled": true, "slug": "my-shop", "brand_color": "#12B5BE"}'

# Sign one customer out of the portal everywhere
curl -X DELETE "https://waabek.com/api/v1/portal/sessions?phone=966501234567" \
  -H "X-API-Key: YOUR_API_KEY"
```

```javascript
const headers = { "X-API-Key": process.env.WABEK_API_KEY, "Content-Type": "application/json" };

const { portal } = await fetch("https://waabek.com/api/v1/portal/settings", { headers }).then(r => r.json());
console.log(portal.url);

await fetch("https://waabek.com/api/v1/portal/settings", {
  method: "PATCH",
  headers,
  body: JSON.stringify({ sections: { quotes: false } }),
});
```

```php
<?php
$ch = curl_init("https://waabek.com/api/v1/portal/sessions?phone=966501234567");
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => "DELETE",
  CURLOPT_HTTPHEADER => ["X-API-Key: " . getenv("WABEK_API_KEY")],
  CURLOPT_RETURNTRANSFER => true,
]);
echo curl_exec($ch);
```

```python
import os, requests

headers = {"X-API-Key": os.environ["WABEK_API_KEY"]}
r = requests.get("https://waabek.com/api/v1/portal/sessions", headers=headers)
print(r.json()["sessions"])
```
