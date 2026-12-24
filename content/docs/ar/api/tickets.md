---
title: "تذاكر الدعم"
description: "GET/POST /api/v1/tickets و GET/PATCH /api/v1/tickets/{id} — أنشئ تذاكر دعم العملاء وتابعها."
seo_description: "أنشئ تذاكر الدعم من موقعك أو نظام طلباتك عبر /api/v1/tickets واقرأها وحدّثها، مع أهداف مستوى الخدمة والتصعيد التلقائي كأي تذكرة أخرى."
section: api
order: 20
slug: api/tickets
---

# تذاكر الدعم

```
GET   /api/v1/tickets
POST  /api/v1/tickets
GET   /api/v1/tickets/{id}
PATCH /api/v1/tickets/{id}
```

أنشئ التذاكر من أنظمتك (نموذج في موقعك، نظام الطلبات…) واقرأها أو حدّثها. تحصل التذاكر المُنشأة هنا على أهداف مستوى الخدمة الخاصة بحسابك (التذاكر › مستوى الخدمة والإعدادات) وتُصعَّد تلقائيًا مثل أي تذكرة أخرى.

تتطلب باقة **Business** (تذاكر الدعم) وصلاحية الوصول إلى الـ API. المفاتيح المقيّدة بصلاحيات معيّنة تحتاج `contacts:read` للقراءة و`contacts:write` للإنشاء والتعديل؛ أما المفاتيح ذات الصلاحية الكاملة فتعمل كما هي.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST وPATCH) |

## عرض التذاكر

`GET /api/v1/tickets`

| المعامل | النوع | الوصف |
|---|---|---|
| `status` | نص | `open` أو `pending` أو `on_hold` أو `resolved` أو `closed` |
| `priority` | نص | `low` أو `normal` أو `high` أو `urgent` |
| `phone` | نص | تذاكر جهة الاتصال صاحبة هذا الرقم فقط |
| `contact_id` | نص (UUID) | تذاكر جهة الاتصال هذه فقط |
| `limit` | عدد صحيح | من `1` إلى `100`، الافتراضي `50` |
| `offset` | عدد صحيح | عدد التذاكر المتخطّاة، الافتراضي `0` |

الأحدث أولًا. الاستجابة: `{ "data": [ticket…], "total": 12, "limit": 50, "offset": 0 }`.

## إنشاء تذكرة

`POST /api/v1/tickets`

| الحقل | النوع | الوصف |
|---|---|---|
| `subject` | نص، **مطلوب** | حتى 200 حرف |
| `description` | نص | التفاصيل، حتى 10,000 حرف |
| `priority` | نص | `low` أو `normal` (الافتراضي) أو `high` أو `urgent` |
| `phone` | نص | رقم جهة اتصال موجودة (أرقام مع رمز الدولة) |
| `contact_id` | نص (UUID) | أو معرّف جهة الاتصال |
| `category` | نص | اسم أحد تصنيفات التذاكر لديك |
| `notify_customer` | منطقي | إرسال تحديثات الحالة إلى العميل عبر واتساب (عند تفعيلها في إعداداتك) |
| `tags` | مصفوفة نصوص | حتى 20 وسمًا |

```json
{
  "subject": "Order #4821 arrived damaged",
  "description": "The customer sent photos of the box.",
  "priority": "high",
  "phone": "966500000000",
  "category": "Delivery",
  "notify_customer": true
}
```

`201 Created`

```json
{
  "data": {
    "id": "5f0c1e2a-7b3d-4c8e-9a1f-2b3c4d5e6f70",
    "number": 1042,
    "subject": "Order #4821 arrived damaged",
    "description": "The customer sent photos of the box.",
    "status": "open",
    "priority": "high",
    "category": { "id": "a1b2c3d4-0000-4000-8000-000000000001", "name": "Delivery" },
    "contact": { "id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f", "name": "Sara", "phone": "966500000000" },
    "assignee_id": null,
    "source": "api",
    "tags": [],
    "sla": {
      "first_response_due_at": "2026-12-14T10:00:00.000Z",
      "first_response_at": null,
      "resolution_due_at": "2026-12-14T17:00:00.000Z",
      "breached": false,
      "escalation_level": 0
    },
    "resolved_at": null,
    "closed_at": null,
    "created_at": "2026-12-14T09:00:00.000Z",
    "updated_at": "2026-12-14T09:00:00.000Z"
  }
}
```

## عرض تذكرة

`GET /api/v1/tickets/{id}` — `{id}` هو معرّف التذكرة أو رقمها (`1042`). تضيف الاستجابة `events`: السجل العام (الردود، تغييرات الحالة والأولوية، التصعيد، إجابات الاستبيان). الملاحظات الداخلية لا تُعاد أبدًا.

## تحديث تذكرة

`PATCH /api/v1/tickets/{id}`

| الحقل | النوع | الوصف |
|---|---|---|
| `status` | نص | الحالة الجديدة. `resolved` يرسل استبيان الرضا إذا كان مفعّلًا |
| `priority` | نص | الأولوية الجديدة (تُعاد حساب مهلات مستوى الخدمة) |
| `comment` | نص | يضيف ردًا إلى السجل (ويُحتسب ردًا أول) |
| `send_to_customer` | منطقي | أرسل `comment` أيضًا إلى العميل عبر واتساب. توضح الاستجابة عندها هل وصل الرد إلى واتساب: `"sent": true`، أو `"sent": false` مع `send_error` (`outside_window` أو `opted_out` أو `no_contact` أو `no_whatsapp_number` …). ويبقى الرد في السجل في الحالتين |

تُعيد التذكرة المحدّثة بالشكل `{ "data": ticket }`.

## الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| 400 | `invalid_subject`، `invalid_phone` | حقل ناقص أو غير صالح |
| 400 | `invalid_parameter` | قيمة غير معروفة في `status` أو `priority` أو `category`، أو `contact_id` / `phone` لا يمكن أن تكون صحيحة؛ يذكرها `parameter` |
| 401 | — | مفتاح API غير صالح |
| 403 | `plan_feature` | باقتك لا تشمل تذاكر الدعم |
| 403 | `permission_denied` | المفتاح لا يملك `contacts:read` / `contacts:write` |
| 404 | `contact_not_found`، `not_found` | لا توجد جهة اتصال بهذا الرقم / لا توجد تذكرة كهذه |
| 429 | `rate_limited` | طلبات كثيرة جدًا (100 في الدقيقة لكل مفتاح) |

## أمثلة

```bash
curl -X POST https://waabek.com/api/v1/tickets \
  -H "X-API-Key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"subject":"Order #4821 arrived damaged","priority":"high","phone":"966500000000"}'
```

```javascript
const res = await fetch('https://waabek.com/api/v1/tickets?status=open', {
  headers: { 'X-API-Key': 'YOUR_API_KEY' },
})
const { data } = await res.json()
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/tickets/1042');
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => 'PATCH',
  CURLOPT_HTTPHEADER => ['X-API-Key: YOUR_API_KEY', 'Content-Type: application/json'],
  CURLOPT_POSTFIELDS => json_encode(['status' => 'resolved']),
  CURLOPT_RETURNTRANSFER => true,
]);
$ticket = json_decode(curl_exec($ch), true);
```

```python
import requests
r = requests.post(
    "https://waabek.com/api/v1/tickets",
    headers={"X-API-Key": "YOUR_API_KEY"},
    json={"subject": "Order #4821 arrived damaged", "phone": "966500000000"},
)
print(r.json()["data"]["number"])
```
