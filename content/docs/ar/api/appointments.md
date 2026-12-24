---
title: "المواعيد"
description: "GET/POST/PATCH /api/v1/appointments — عرض الخدمات والأوقات المتاحة، وحجز المواعيد ونقلها وإلغاؤها."
seo_description: "اعرض خدماتك وأوقاتها المتاحة عبر واجهة المواعيد البرمجية، وأنشئ الحجوزات من موقعك أو نظامك، وأكّدها أو انقلها أو ألغها بقواعد لوحة التحكم نفسها."
section: api
order: 14
slug: api/appointments
---

# المواعيد

```
GET   /api/v1/appointments/services
GET   /api/v1/appointments/slots
GET   /api/v1/appointments
POST  /api/v1/appointments
GET   /api/v1/appointments/{id}
PATCH /api/v1/appointments/{id}
```

اقرأ خدماتك القابلة للحجز وأوقاتها المتاحة، وأنشئ الحجوزات من موقعك أو نظامك، ثم أكّدها أو انقلها أو ألغِها. تخضع الحجوزات عبر API للقواعد نفسها المطبّقة في لوحة التحكم وصفحة الحجز: ساعات العمل، والإجازات، وفترات الفصل بين المواعيد، ومنع الحجز المزدوج للموظف نفسه، ورسالة التأكيد للعميل على واتساب.

> **ملاحظة:** المواعيد متاحة في باقتَي **Pro** و**Business**. الباقات الأخرى تحصل على `403` بالرمز `plan_feature`. لإعداد الخدمات والموظفين راجع [المواعيد والحجوزات](/docs/guides/appointments).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST وPATCH) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` (كل المسارات) | `contacts:read` |
| `POST` / `PATCH` | `contacts:write` (الحجز ينشئ جهة اتصال العميل أو يحدّثها) |

المفاتيح ذات الوصول الكامل تعمل مع كل الطلبات. أعضاء الفريق الذين يستدعون الواجهة بجلسة لوحة التحكم يحتاجون إلى صلاحية قسم **المواعيد والطابور والفعاليات** (عرض لطلبات `GET`، وتعديل للكتابة). راجع [أمان مفاتيح API](/docs/security/api-keys).

## المناطق الزمنية

كل الأوقات بصيغة ISO 8601 بتوقيت UTC (مثل `2026-12-15T07:30:00.000Z`). تُحسب الأوقات المتاحة حسب **المنطقة الزمنية لنشاطك** (المواعيد ← الإعدادات)، ومعاملات `date` أيام تقويمية في تلك المنطقة. يوضّح الحقل `timezone` في استجابة الأوقات المنطقةَ المستخدمة.

## عرض الخدمات

```
GET /api/v1/appointments/services
```

`200 OK`

```json
{
  "services": [
    {
      "id": "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c",
      "name": "Haircut",
      "description": "Wash, cut and styling",
      "duration_min": 45,
      "price": 120,
      "is_public": true,
      "staff": [
        { "id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b", "name": "Lina" }
      ]
    }
  ]
}
```

تُعرض الخدمات النشطة فقط. تكون قيمة `is_public` هي `false` للخدمات المخفية عن صفحة الحجز العامة (ويمكن حجزها عبر API مع ذلك).

## الأوقات المتاحة

```
GET /api/v1/appointments/slots
```

| المعامل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `service_id` | string (UUID) | نعم | الخدمة |
| `date` | string `YYYY-MM-DD` | لا | اليوم الأول. الافتراضي: اليوم حسب منطقة نشاطك الزمنية |
| `days` | integer | لا | عدد الأيام، من `1` إلى `14`. الافتراضي `1` |
| `staff_id` | string (UUID) | لا | هذا الموظف فقط. بدونه يُسند كل وقت إلى الموظف المتاح الأقل انشغالًا |

`200 OK`

```json
{
  "timezone": "Asia/Riyadh",
  "days": [
    {
      "date": "2026-12-15",
      "slots": [
        { "start": "2026-12-15T06:00:00.000Z", "staff_id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b" },
        { "start": "2026-12-15T06:15:00.000Z", "staff_id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b" }
      ]
    }
  ]
}
```

تراعي الأوقات الحدَّ الأدنى للإشعار المسبق ومدى الحجز المحدّدين في إعداداتك. مرّر قيمتَي `start` و`staff_id` من الوقت المختار إلى **إنشاء موعد**.

## عرض المواعيد

```
GET /api/v1/appointments
```

| المعامل | النوع | الوصف |
|---|---|---|
| `from` | string (ISO 8601) | بداية النطاق (حسب وقت البدء). الافتراضي: الآن |
| `to` | string (ISO 8601) | نهاية النطاق. الافتراضي: `from` + 31 يومًا، وبحد أقصى 62 يومًا بعد `from` |
| `status` | string | حالات مفصولة بفواصل، مثل `confirmed,pending` |
| `phone` | string | رقم العميل (أرقام مع رمز الدولة) |
| `staff_id` | string (UUID) | موظف واحد |

تُعيد حتى **500** موعد، الأقرب أولًا.

```json
{
  "appointments": [
    {
      "id": "c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f",
      "user_id": "0f9e8d7c-6b5a-4f3e-8d2c-1b0a9f8e7d6c",
      "service_id": "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c",
      "staff_id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b",
      "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
      "customer_name": "Sara",
      "customer_phone": "966500000000",
      "customer_email": null,
      "starts_at": "2026-12-15T06:00:00.000Z",
      "ends_at": "2026-12-15T06:45:00.000Z",
      "status": "confirmed",
      "source": "api",
      "notes": null,
      "price": 120,
      "currency": "SAR",
      "deposit_amount": 0,
      "deposit_status": "none",
      "payment_id": null,
      "hold_expires_at": null,
      "customer_confirmed_at": null,
      "reminders_sent": [],
      "risk_score": 25,
      "risk_level": "low",
      "cancelled_at": null,
      "cancel_reason": null,
      "google_event_id": null,
      "created_by": null,
      "created_at": "2026-12-10T09:12:00.000Z",
      "updated_at": "2026-12-10T09:12:00.000Z",
      "manage_url": "https://waabek.com/book/manage/4f1a9c2e7b3d5f6a8c0e1b2d3f4a5c6e7b8d9f0a1c2e"
    }
  ]
}
```

| الحقل | النوع | الوصف |
|---|---|---|
| `id` | string (UUID) | معرّف الموعد |
| `service_id` / `staff_id` / `contact_id` | string أو null | الخدمة والموظف وجهة الاتصال |
| `customer_name` / `customer_phone` / `customer_email` | string أو null | بيانات العميل (الرقم أرقام مع رمز الدولة) |
| `starts_at` / `ends_at` | string (ISO 8601) | البداية والنهاية (UTC) |
| `status` | string | راجع [الحالات](#الحالات) |
| `source` | string | `dashboard` و`public` (صفحة الحجز) و`whatsapp` و`api` و`waitlist` |
| `price` / `currency` | number / string | سعر الخدمة وقت الحجز |
| `deposit_amount` / `deposit_status` | number / string | العربون المطلوب؛ `none` و`pending` و`paid` و`expired` و`refunded` |
| `hold_expires_at` | string أو null | موعد تحرير الحجز المؤقت إن لم يُدفع العربون |
| `customer_confirmed_at` | string أو null | وقت تأكيد العميل عبر واتساب |
| `reminders_sent` | integer[] | التذكيرات المرسلة، بالدقائق قبل البدء (مثل `[1440, 120]`) |
| `risk_score` / `risk_level` | integer / string | خطر عدم الحضور من `0` إلى `100`؛ `low` و`medium` و`high` |
| `cancelled_at` / `cancel_reason` | string أو null | وقت الإلغاء وسببه (`customer` و`api` و`deposit_unpaid`…) |
| `manage_url` | string | صفحة العميل لعرض الموعد أو نقله أو إلغائه |

قد تتضمن الاستجابة حقولًا إضافية؛ تجاهل ما لا تحتاج إليه.

### الحالات

| الحالة | المعنى |
|---|---|
| `pending_payment` | بانتظار العربون؛ الوقت محجوز مؤقتًا حتى `hold_expires_at` |
| `pending` | بانتظار تأكيد العميل (خطر عدم حضور مرتفع) |
| `confirmed` | مؤكد |
| `completed` | مكتمل |
| `cancelled` | ملغى (أصبح الوقت متاحًا من جديد) |
| `no_show` | لم يحضر العميل |

## إنشاء موعد

```
POST /api/v1/appointments
```

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `service_id` | string (UUID) | نعم | الخدمة |
| `starts_at` | string (ISO 8601) | نعم | وقت البدء، وعادةً قيمة `start` من **الأوقات المتاحة** |
| `phone` | string | نعم | رقم واتساب العميل مع رمز الدولة (من 7 إلى 15 رقمًا) |
| `name` | string | لا | اسم العميل |
| `staff_id` | string (UUID) | لا | الموظف. بدونه يُختار الموظف المتاح الأقل انشغالًا |
| `email` | string | لا | بريد العميل |
| `notes` | string | لا | ملاحظات داخلية (حتى 2000 حرف) |
| `notify` | boolean | لا | `false` لعدم إرسال التأكيد على واتساب. الافتراضي `true` |

يُبحث عن جهة اتصال العميل برقم الهاتف أو تُنشأ (إذا سمح حد جهات الاتصال في باقتك). تُنشأ حجوزات API بالحالة `confirmed` (أو `pending` عند ارتفاع خطر عدم الحضور مع تفعيل الحماية)، ولا يُطلب عربون عبر API.

`201 Created`

```json
{
  "appointment": {
    "id": "c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f",
    "status": "confirmed",
    "source": "api",
    "starts_at": "2026-12-15T06:00:00.000Z",
    "ends_at": "2026-12-15T06:45:00.000Z",
    "staff_id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b",
    "manage_url": "https://waabek.com/book/manage/4f1a9c2e7b3d5f6a8c0e1b2d3f4a5c6e7b8d9f0a1c2e"
  }
}
```

يحتوي الكائن `appointment` على كل حقول **عرض المواعيد**.

## عرض موعد

```
GET /api/v1/appointments/{id}
```

`200 OK` مع `{ "appointment": { … } }`، أو `404` إذا لم يكن المعرّف في حسابك.

## تعديل موعد

```
PATCH /api/v1/appointments/{id}
```

| `action` | حقول أخرى | الأثر |
|---|---|---|
| `cancel` | `reason` (اختياري)، `notify` (الافتراضي `true`) | يلغي الموعد ويُبلغ العميل ويعرض الوقت المتاح على قائمة الانتظار |
| `reschedule` | `starts_at` (إلزامي)، `staff_id` (اختياري)، `notify` (الافتراضي `true`) | ينقل الموعد بعد التحقق من ساعات العمل وتوفّر الوقت؛ وتبدأ التذكيرات من جديد |
| `confirm` | — | يجعل الحالة `confirmed` |
| `complete` | — | يجعل الحالة `completed` |
| `no_show` | — | يجعل الحالة `no_show` (وتُحتسب في خطر عدم حضور العميل) |

```json
{ "action": "reschedule", "starts_at": "2026-12-16T08:00:00.000Z" }
```

`200 OK` مع `{ "appointment": { … } }`. إلغاء موعد ملغى مسبقًا يُعيده دون تغيير. وتُرفض `confirm` و`complete` و`no_show` لموعد ملغى، و`cancel` لموعد مكتمل أو مُعلَّم بعدم الحضور (`400` بالرمز `invalid_status`).

## الأخطاء

| الحالة | `code` | متى |
|---|---|---|
| `400` | `invalid_fields` | حقل إلزامي مفقود أو غير صالح (يذكرها الحقل `fields`) |
| `400` | `invalid_time` | قيمة `starts_at` ليست وقتًا صالحًا أو أنها في الماضي |
| `400` | `outside_hours` | الوقت خارج ساعات عمل الموظف |
| `400` | `invalid_phone` | رقم الهاتف ليس من 7 إلى 15 رقمًا |
| `400` | `service_not_found` / `staff_not_found` | خدمة غير معروفة، أو لا يقدّمها أي موظف نشط |
| `400` | `invalid_status` | الإجراء غير ممكن في حالة الموعد الحالية |
| `401` | — | `Invalid API key` |
| `403` | `plan_feature` | باقتك لا تشمل المواعيد |
| `403` | `permission_denied` | المفتاح لا يملك `contacts:read` / `contacts:write` |
| `403` | `member_forbidden` | دور عضو الفريق لا يسمح بذلك |
| `403` | `plan_no_api` | باقتك لا تشمل الوصول إلى API |
| `404` | — | الموعد غير موجود |
| `409` | `slot_taken` | حجز شخص آخر هذا الوقت — اطلب الأوقات المتاحة من جديد |
| `429` | `rate_limited` | تجاوز 100 طلب في الدقيقة لهذا المفتاح (راجع `Retry-After`) |

راجع أيضًا [الأخطاء](/docs/api/errors) و[حدود الطلبات](/docs/api/rate-limits).

## أمثلة

```bash
# 1. Free times for a service over the next 7 days
curl "https://waabek.com/api/v1/appointments/slots?service_id=5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c&days=7" \
  -H "X-API-Key: $WABEK_API_KEY"

# 2. Book the first one
curl -X POST "https://waabek.com/api/v1/appointments" \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"service_id":"5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c","staff_id":"9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b","starts_at":"2026-12-15T06:00:00.000Z","name":"Sara","phone":"966500000000"}'

# 3. Cancel it
curl -X PATCH "https://waabek.com/api/v1/appointments/c3f1e2d4-5b6a-4c7d-8e9f-0a1b2c3d4e5f" \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"action":"cancel","reason":"Customer called"}'
```

```javascript
const headers = { "X-API-Key": process.env.WABEK_API_KEY, "Content-Type": "application/json" };
const serviceId = "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c";

const slots = await fetch(`https://waabek.com/api/v1/appointments/slots?service_id=${serviceId}&days=7`, { headers }).then(r => r.json());
const first = slots.days.flatMap(d => d.slots)[0];
if (!first) throw new Error("No free time");

const res = await fetch("https://waabek.com/api/v1/appointments", {
  method: "POST",
  headers,
  body: JSON.stringify({ service_id: serviceId, staff_id: first.staff_id, starts_at: first.start, name: "Sara", phone: "966500000000" }),
});
if (res.status === 409) console.log("Taken, pick another time");
else console.log((await res.json()).appointment);
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/appointments');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_POST           => true,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY'), 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS     => json_encode([
        'service_id' => '5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c',
        'starts_at'  => '2026-12-15T06:00:00.000Z',
        'name'       => 'Sara',
        'phone'      => '966500000000',
    ]),
]);
$data = json_decode(curl_exec($ch), true);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

echo $status === 201 ? $data['appointment']['manage_url'] : ($data['code'] ?? 'error');
```

```python
import os
import requests

headers = {"X-API-Key": os.environ["WABEK_API_KEY"]}
service_id = "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c"

slots = requests.get(
    "https://waabek.com/api/v1/appointments/slots",
    headers=headers,
    params={"service_id": service_id, "days": 7},
    timeout=30,
).json()
first = next((s for d in slots["days"] for s in d["slots"]), None)

if first:
    resp = requests.post(
        "https://waabek.com/api/v1/appointments",
        headers=headers,
        json={"service_id": service_id, "staff_id": first["staff_id"], "starts_at": first["start"], "name": "Sara", "phone": "966500000000"},
        timeout=30,
    )
    print(resp.status_code, resp.json())
```
