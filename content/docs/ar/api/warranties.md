---
title: "الضمانات"
description: "GET / POST /api/v1/warranties — عرض ضمانات منتجات العميل وتسجيل ضمانات جديدة."
seo_description: "اعرض ضمانات منتجات عملائك وسجّل ضمانات جديدة عبر /api/v1/warranties، ويذكّر WABEK العميل على واتساب قبل انتهاء الضمان مع عرض لتمديده."
section: api
order: 30
slug: api/warranties
---

# الضمانات

```
GET  /api/v1/warranties
POST /api/v1/warranties
```

اقرأ ضمانات منتجات عملائك وسجّل ضمانات جديدة. يذكّر WABEK العميل على واتساب قبل انتهاء الضمان (مع عرض لتمديده)، ويظهر الضمان في صفحة جهة الاتصال في لوحة التحكم.

يتطلب باقة تتضمن **الضمانات والصيانة**. يحتاج المفتاح صلاحية `contacts:read` للعرض و`contacts:write` للتسجيل.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (في POST) |

## عرض الضمانات

| المعامل | النوع | الوصف |
|---|---|---|
| `phone` | نص | رقم العميل بالصيغة الدولية، مثل `966500000000` |
| `contact_id` | نص (UUID) | معرّف العميل (بدل `phone`) |
| `status` | نص | `active` (يشمل التي تنتهي قريبًا)، أو `expiring` (متبقٍ 30 يومًا أو أقل)، أو `expired`، أو `void` |
| `limit` | عدد صحيح | من `1` إلى `500`. الافتراضي `100` |
| `page` | عدد | الافتراضي `1` |

دون `phone` أو `contact_id` تحصل على ضمانات الحساب مرتبةً بالأقرب انتهاءً. الرقم غير المعروف يعيد قائمة فارغة.

## تسجيل ضمان

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `phone` | نص | نعم* | رقم العميل. تُنشأ جهة اتصال جديدة إن لم يكن الرقم معروفًا |
| `contact_id` | نص (UUID) | نعم* | عميل موجود (بدل `phone`) |
| `name` | نص | لا | اسم جهة الاتصال الجديدة |
| `product_name` | نص | نعم | المنتج، حتى 160 حرفًا |
| `serial_number` | نص | لا | الرقم التسلسلي |
| `purchase_date` | نص (`YYYY-MM-DD`) | لا | تاريخ الشراء |
| `starts_on` | نص (`YYYY-MM-DD`) | لا | بداية التغطية. الافتراضي: `purchase_date` وإلا اليوم |
| `months` | عدد صحيح | نعم** | مدة الضمان، من `1` إلى `240` |
| `expires_on` | نص (`YYYY-MM-DD`) | نعم** | آخر يوم مشمول (بدل `months`) |
| `remind_days_before` | عدد صحيح | لا | تذكير على واتساب قبل النهاية بهذا العدد من الأيام، من `0` إلى `365` (`0` = بلا تذكير). الافتراضي `30` |
| `notes` | نص | لا | ملاحظات داخلية |

\* أرسل `phone` أو `contact_id`. \*\* أرسل `months` أو `expires_on`. مع `months`، ينتهي ضمان مدته 12 شهرًا يبدأ في `2026-01-15` في `2027-01-14`.

## الاستجابة

`200 OK` (العرض) · `201 Created` (التسجيل)

```json
{
  "warranty": {
    "id": "5c0a1b2c-3d4e-4f50-8a1b-2c3d4e5f6a7b",
    "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    "product_name": "Split AC 18000 BTU",
    "serial_number": "AC18-55K21",
    "purchase_date": "2026-12-01",
    "starts_on": "2026-12-01",
    "expires_on": "2028-11-30",
    "status": "active",
    "state": "active",
    "source": "api",
    "remind_days_before": 30,
    "reminder_sent_at": null,
    "notes": null,
    "contact": { "id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f", "name": "Sara", "phone": "966500000000" },
    "created_at": "2026-12-10T09:30:00.000Z",
    "updated_at": "2026-12-10T09:30:00.000Z"
  }
}
```

يعيد العرض `{ "warranties": [ … ], "total": 240, "page": 1, "limit": 100 }` بالحقول نفسها. قيمة `state` هي `active` أو `expiring` أو `expired` أو `void`، وتُحسب بالمنطقة الزمنية للحساب.

## الأخطاء

| الحالة | `error` / `code` |
|---|---|
| `400` | حقل غير صالح؛ يحدده `field` |
| `401` | `Invalid API key` |
| `403` | `plan_feature` (الباقة لا تتضمن الضمانات)، أو `permission_denied`، أو `plan_limit` (بلغت حد جهات الاتصال) |
| `404` | `contact_not_found` |
| `429` | `Too many requests` |

## أمثلة

```bash
curl -X POST "https://waabek.com/api/v1/warranties" \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"phone":"966500000000","name":"Sara","product_name":"Split AC 18000 BTU","serial_number":"AC18-55K21","purchase_date":"2026-12-01","months":24}'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/warranties?phone=966500000000", {
  headers: { "X-API-Key": process.env.WABEK_API_KEY },
});
const { warranties } = await res.json();
console.log(warranties.map(w => `${w.product_name}: ${w.state} until ${w.expires_on}`));
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/warranties');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_POST           => true,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY'), 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS     => json_encode(['phone' => '966500000000', 'product_name' => 'Split AC 18000 BTU', 'months' => 24]),
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);
echo $data['warranty']['expires_on'] ?? $data['error'];
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/v1/warranties",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={"phone": "966500000000", "product_name": "Split AC 18000 BTU", "months": 24},
    timeout=30,
)
print(resp.json())
```
