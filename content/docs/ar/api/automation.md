---
title: "تسلسلات المتابعة"
description: "GET/POST/DELETE /api/v1/automation — عرض تسلسلات المتابعة، وإضافة عميل إليها من نظامك، وقراءة الاشتراك وإيقافه."
section: api
order: 31
slug: api/automation
---

# تسلسلات المتابعة

```
GET    /api/v1/automation/sequences
POST   /api/v1/automation/sequences/{id}/enroll
GET    /api/v1/automation/enrollments/{id}
DELETE /api/v1/automation/enrollments/{id}
```

أضف عميلًا إلى تسلسل متابعة من موقعك أو متجرك أو نظامك الداخلي — مثلًا فور طلبه عرض سعر — وأوقفه عندما لا تحتاجه. تتبع الإضافة عبر الـ API نفس قواعد لوحة التحكم: تُرسل الخطوات من رقم واتساب الخاص بك في مواعيدها، ويتوقف الاشتراك تلقائيًا عندما يرد العميل أو يحجز أو يدفع أو تُربح الصفقة أو تُخسر (حسب إعدادات التسلسل).

> **ملاحظة:** تسلسلات المتابعة متاحة في باقتي **الاحترافية** و**الأعمال**. الباقات الأخرى تحصل على `403` `plan_feature`. طريقة إنشاء تسلسل: [الأتمتة والتوزيع ودردشة الفريق](/docs/guides/automation).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` | `contacts:read` |
| `POST` / `DELETE` | `contacts:write` |

المفاتيح ذات الوصول الكامل تعمل لكل الطلبات. أعضاء الفريق الذين يستدعون الواجهة بجلسة لوحة التحكم يحتاجون صلاحية قسم **أتمتة CRM** (عرض لطلبات `GET`، وتعديل للكتابة). راجع [أمان المفاتيح](/docs/security/api-keys).

## عرض التسلسلات

```
GET /api/v1/automation/sequences
```

`200 OK`

```json
{
  "sequences": [
    {
      "id": "8d2f6a1c-3b4e-4f5a-9c8d-7e6f5a4b3c2d",
      "name": "متابعة عرض السعر",
      "description": "ثلاث رسائل تذكير بعد عرض السعر ثم مهمة اتصال.",
      "is_active": true,
      "created_at": "2026-12-01T09:12:00.000Z",
      "step_count": 4,
      "active_enrollments": 18
    }
  ]
}
```

## إضافة عميل

```
POST /api/v1/automation/sequences/{id}/enroll
```

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `contact_id` | نص (UUID) | أحدهما | العميل |
| `phone` | نص | أحدهما | رقم العميل مع رمز الدولة (أرقام فقط). يجب أن يكون العميل موجودًا — أنشئه عبر [`POST /api/v1/contacts`](/docs/api/create-contact) |
| `deal_id` | نص (UUID) | لا | يربط الاشتراك بصفقة: يتوقف عند ربحها أو خسارتها |

```bash
curl -X POST https://waabek.com/api/v1/automation/sequences/8d2f6a1c-3b4e-4f5a-9c8d-7e6f5a4b3c2d/enroll \
  -H "X-API-Key: $WABEK_API_KEY" -H "Content-Type: application/json" \
  -d '{ "phone": "966500000000" }'
```

`201 Created`

```json
{
  "enrollment": {
    "id": "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b",
    "sequence_id": "8d2f6a1c-3b4e-4f5a-9c8d-7e6f5a4b3c2d",
    "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    "deal_id": null,
    "status": "active",
    "next_step": 0,
    "next_run_at": "2026-12-11T10:00:00.000Z",
    "stop_reason": null,
    "enrolled_by": "api",
    "enrolled_at": "2026-12-11T09:00:00.000Z",
    "finished_at": null
  }
}
```

لا يمكن أن يكون العميل في التسلسل نفسه إلا مرة واحدة في الوقت نفسه.

| الحالة | `code` | المعنى |
|---|---|---|
| `400` | `invalid_fields` | لم يُرسل `contact_id` ولا `phone` |
| `404` | `not_found` | لا يوجد هذا التسلسل في حسابك |
| `404` | `contact_not_found` | لا يوجد عميل بهذا المعرّف أو الرقم |
| `409` | `already_enrolled` | العميل نشط بالفعل في هذا التسلسل |
| `409` | `opted_out` | العميل ألغى الاشتراك في الرسائل أو محظور |
| `409` | `inactive` / `no_steps` | التسلسل متوقف أو بلا خطوات |

## قراءة اشتراك

```
GET /api/v1/automation/enrollments/{id}
```

`200 OK` — الاشتراك ونتيجة كل خطوة حتى الآن:

```json
{
  "enrollment": { "id": "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b", "status": "stopped", "stop_reason": "reply", "next_step": 2, "...": "..." },
  "history": [
    { "step_id": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "status": "sent", "error": null, "created_at": "2026-12-11T10:00:04.000Z" },
    { "step_id": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "status": "replied", "error": null, "created_at": "2026-12-11T13:41:10.000Z" }
  ]
}
```

| الحقل | القيم |
|---|---|
| `status` | `active`، `completed`، `stopped`، `failed` |
| `stop_reason` | `reply`، `booking`، `payment`، `deal_won`، `deal_lost`، `manual`، `api`، `opted_out`، `contact_gone` |
| `history[].status` | `sent`، `failed` (مع `error`، مثل `outside_window` عندما تكون نافذة 24 ساعة مغلقة ولا يوجد قالب للخطوة)، `task` (خطوة مهمة)، `replied` (رد العميل بعد هذه الخطوة) |

## إيقاف اشتراك

```
DELETE /api/v1/automation/enrollments/{id}
```

يوقف اشتراكًا نشطًا (`stop_reason` = `api`) ويعيده بنفس شكل **قراءة اشتراك**. إيقاف اشتراك منتهٍ لا يغيّر شيئًا.

## نافذة واتساب والقوالب

تُرسل خطوات النص والوسائط كرسائل عادية ما دامت نافذة الـ 24 ساعة للعميل مفتوحة. خارجها لا يمكن لأرقام WhatsApp Cloud API إلا إرسال قالب معتمد: أضف قالبًا للخطوة (بمتغير واحد في النص، أو بالمتغيرات التي تحددها) وسيُستخدم تلقائيًا؛ وبدونه تُسجّل الخطوة `failed` مع `outside_window` وينتقل التسلسل للخطوة التالية. أرقام واتساب ويب لا تخضع للنافذة.

## ويب هوك قواعد الأتمتة

يمكن لقواعد الأتمتة استدعاء رابط HTTPS خاص بك (إجراء **استدعاء ويب هوك**). كل استدعاء هو `POST` بصيغة JSON:

```json
{
  "event": "crm.automation",
  "rule": { "id": "…", "name": "مزامنة الصفقات الرابحة مع نظام ERP", "trigger": "deal_won" },
  "fired_at": "2026-12-11T09:00:00.000Z",
  "deal": { "id": "…", "title": "…", "value": 12500, "currency": "SAR", "status": "won", "...": "..." },
  "contact": { "id": "…", "phone": "966500000000", "name": "…", "...": "..." },
  "task": null
}
```

الترويسات: `X-WABEK-Event: crm.automation` و`X-WABEK-Delivery` (معرّف فريد) و`X-WABEK-Timestamp` (ثوانٍ يونكس) و`X-WABEK-Signature: sha256=<hex>` — وهو HMAC-SHA256 للقيمة `timestamp + "." + body` بمفتاح التوقيع الخاص بالقاعدة (يظهر في محرر القاعدة). أجب بـ `2xx` خلال 6 ثوانٍ؛ وتظهر النتيجة في سجل تنفيذ القاعدة.
