---
title: "الرحلات"
description: "GET/POST /api/v1/journeys — عرض الرحلات، وإرسال أحداث API تبدأ الرحلات أو تحرّكها، وتسجيل العملاء وقراءة التسجيلات."
section: api
order: 15
slug: api/journeys
---

# الرحلات

```
GET   /api/v1/journeys
POST  /api/v1/journeys/events
GET   /api/v1/journeys/{id}/enrolments
POST  /api/v1/journeys/{id}/enrolments
```

ابدأ الرحلات من أنظمتك (فاتورة مدفوعة في نظامك المحاسبي، تسجيل في موقعك…)، وحرّك العملاء الذين تنتظرهم رحلة، وسجّل العملاء مباشرة. طريقة عمل الرحلات: [رحلات العملاء](/docs/guides/journeys).

> **ملاحظة:** الرحلات متاحة في باقة **الأعمال**. تحصل الباقات الأخرى على `403` `plan_feature`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` | `crm:read` |
| `POST` | `crm:write` |

يحتاج أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم إلى قسم **رحلات العملاء وبيئة الاختبار وصفحات الهبوط** (عرض لـ `GET`، تعديل لـ `POST`).

## عرض الرحلات

```
GET /api/v1/journeys
```

`200 OK`

```json
{
  "journeys": [
    {
      "id": "2f7d1c1f-2a11-4c55-9b8d-0b8f6a4e3f0c",
      "name": "متابعة الفواتير",
      "status": "active",
      "version": 3,
      "trigger": { "type": "api_event", "event": "invoice.paid" },
      "enrolled": 1840,
      "converted": 386,
      "created_at": "2026-11-02T08:00:00.000Z",
      "updated_at": "2026-12-10T14:12:00.000Z"
    }
  ]
}
```

`status` هي `draft` أو `active` أو `paused` (لا تُعرض الرحلات المؤرشفة). `version` هو الإصدار المنشور (`null` قبل أول نشر).

## إرسال حدث API

```
POST /api/v1/journeys/events
```

```json
{
  "event": "invoice.paid",
  "phone": "966501234567",
  "data": { "invoice_number": "INV-1042", "amount": 450 }
}
```

| الحقل | مطلوب | الوصف |
|---|---|---|
| `event` | نعم | اسم الحدث: حروف وأرقام و`.` `_` `:` `-` حتى 64 حرفًا |
| `phone` | أحدهما | رقم العميل مع رمز الدولة (أرقام) |
| `contact_id` | أحدهما | معرّف العميل |
| `data` | لا | حتى 30 قيمة (نص، رقم، true/false). متاحة في الرسائل بصيغة `{{trigger.<key>}}` وفي التفرعات كـ *قيمة من المُشغِّل* |

الحدث:

1. يسجّل العميل في كل رحلة **نشطة** خطوة بدايتها **حدث API** بهذا الاسم (مع مراعاة قواعد إعادة الدخول وحدود كل رحلة).
2. يحرّك العميل في الرحلات التي **تنتظر حدث API هذا**.

`202 Accepted`

```json
{ "ok": true, "contact_id": "0b8f6a4e-3f0c-4c55-9b8d-2f7d1c1f2a11", "enrolled": 1, "moved": 0 }
```

يجب أن يكون العميل موجودًا (وإلا `404` `contact_not_found`) — أنشئه أولًا عبر [إنشاء جهة اتصال](/docs/api/create-contact).

## تسجيل عميل

```
POST /api/v1/journeys/{id}/enrolments
```

```json
{ "phone": "966501234567", "data": { "plan": "gold" } }
```

`201 Created`

```json
{ "enrolment_id": "8a3e…", "status": "waiting", "contact_id": "0b8f…" }
```

`409` مع أحد هذه الرموز عندما لا يمكن للعميل الدخول:

| الرمز | المعنى |
|---|---|
| `enrol_inactive` | الرحلة لا تعمل (مسودة أو متوقفة أو مؤرشفة) |
| `enrol_reentry` | العميل موجود في الرحلة بالفعل، أو الرحلة تسمح بمرور واحد لكل عميل |
| `enrol_cooldown` | مرّ العميل بها خلال مهلة إعادة الدخول |
| `enrol_opted_out` | ألغى العميل الاشتراك والرحلة تتخطى من ألغوا الاشتراك |
| `enrol_max_enrolments` / `enrol_max_active` | بلغت الرحلة حدود العملاء |
| `enrol_month_cap` | استُنفدت التسجيلات الشهرية في باقتك |

## عرض التسجيلات

```
GET /api/v1/journeys/{id}/enrolments?status=waiting&limit=50
```

`status`: ‏`active` أو `waiting` أو `completed` أو `converted` أو `exited` أو `failed` أو `cancelled`. ‏`limit`: من 1 إلى 200 (الافتراضي 50).

```json
{
  "enrolments": [
    { "id": "8a3e…", "version": 3, "contact_id": "0b8f…", "phone": "966501234567", "status": "waiting",
      "current_node": "n7", "wait_until": "2026-12-12T07:00:00.000Z", "entered_at": "2026-12-10T09:30:00.000Z", "finished_at": null }
  ]
}
```

## خطوة Webhook

ترسل خطوة **استدعاء Webhook** في الرحلة طلب `POST` بصيغة JSON إلى رابط `https://` الخاص بك:

```json
{
  "event": "journey.step",
  "journey_id": "2f7d…",
  "enrolment_id": "8a3e…",
  "node_id": "n9",
  "sent_at": "2026-12-11T10:00:00.000Z",
  "contact": { "id": "0b8f…", "phone": "966501234567", "name": "سارة", "email": null, "tags": ["vip"], "lifecycle_stage": "customer", "fields": { "city": "Riyadh" } },
  "trigger": { "invoice_number": "INV-1042" }
}
```

الترويسات: `X-Wabek-Timestamp` (ثوانٍ Unix) و`X-Wabek-Signature` = ‏`HMAC-SHA256(المفتاح، الطابع الزمني + "." + النص الخام)` بصيغة hex. المفتاح في **إدارة العملاء ← الرحلات ← الإعدادات ← كل الرحلات**. أجب بأي `2xx` خلال 8 ثوانٍ؛ أي رد آخر يُحتسب خطوة فاشلة (وتستمر الرحلة).
