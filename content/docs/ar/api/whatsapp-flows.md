---
title: "نماذج واتساب التفاعلية"
description: "GET/POST /api/v1/whatsapp-flows — عرض نماذجك، وإرسال نموذج إلى عميل، وقراءة الإجابات."
seo_description: "أرسل نماذج الحجز وطلب عروض الأسعار داخل واتساب من نظامك عبر /api/v1/whatsapp-flows، واعرض نماذجك المنشورة، واقرأ إجابات العملاء."
section: api
order: 42
slug: api/whatsapp-flows
---

# نماذج واتساب التفاعلية

```
GET   /api/v1/whatsapp-flows
POST  /api/v1/whatsapp-flows/{id}/send
GET   /api/v1/whatsapp-flows/responses
```

أرسل نماذج الحجز وطلبات عروض الأسعار التي أنشأتها في **المبيعات ← نماذج واتساب التفاعلية** من نظامك، واقرأ ما أجاب به العملاء. تُنشأ النماذج وتُنشر من لوحة التحكم؛ والواجهة البرمجية ترسل النماذج المنشورة وتعيد الإجابات.

> **ملاحظة:** نماذج واتساب متاحة في باقتي **Pro** و**Business** وتعمل على أرقام **WhatsApp Cloud API** فقط. الباقات الأخرى تتلقى `403` `plan_feature`. طريقة إنشاء نموذج: [نماذج واتساب التفاعلية](/docs/guides/whatsapp-flows).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` (القائمة والإجابات) | `contacts:read` |
| `POST …/send` | `send` |

المفاتيح ذات الصلاحية الكاملة تعمل مع كل الطلبات. أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم يحتاجون إلى قسم **جذب العملاء** (عرض لطلبات `GET`، وتعديل للإرسال). راجع [أمان مفاتيح API](/docs/security/api-keys).

## عرض النماذج

```
GET /api/v1/whatsapp-flows?status=published&kind=booking
```

| المعامل | الوصف |
|---|---|
| `status` | اختياري: `draft` أو `uploaded` أو `published` أو `deprecated` أو `error` |
| `kind` | اختياري: `booking` أو `quote` |

`200 OK`

```json
{
  "flows": [
    {
      "id": "8d4f2c1a-6b3e-4f7a-9c2d-1e0f3a4b5c6d",
      "kind": "booking",
      "name": "احجز زيارة",
      "language": "ar",
      "status": "published",
      "meta_flow_id": "1029384756",
      "instance_id": "3f2e1d0c-9b8a-4765-8432-10fedcba9876",
      "sends_count": 148,
      "responses_count": 97,
      "published_at": "2026-12-02T09:14:00.000Z",
      "created_at": "2026-11-29T16:40:00.000Z"
    }
  ]
}
```

## إرسال نموذج

```
POST /api/v1/whatsapp-flows/{id}/send
```

```json
{ "phone": "966551230001" }
```

| الحقل | الوصف |
|---|---|
| `phone` | رقم واتساب بالصيغة الدولية، أرقام فقط |
| `contact_id` | أو معرّف إحدى جهات اتصالك |

يُرسل النموذج من الرقم الذي نُشر عليه. لا يسمح واتساب بالرسائل التفاعلية إلا خلال **نافذة خدمة العملاء (24 ساعة)**: يجب أن يكون العميل قد راسل هذا الرقم خلال آخر 24 ساعة.

`201 Created`

```json
{
  "send": {
    "id": "c7b6a5d4-3e2f-4a1b-8c9d-0e1f2a3b4c5d",
    "flow_id": "8d4f2c1a-6b3e-4f7a-9c2d-1e0f3a4b5c6d",
    "contact_id": "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c",
    "phone": "966551230001",
    "status": "sent",
    "wa_message_id": "wamid.HBgMOTY2NTUxMjMwMDAxFQIAERgSQ0E1RjQ3",
    "response": null,
    "result": {},
    "responded_at": null,
    "created_at": "2026-12-11T10:02:41.000Z"
  }
}
```

### الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| `409` | `outside_window` | لم يراسل العميل هذا الرقم خلال آخر 24 ساعة |
| `409` | `not_published` | انشر النموذج من لوحة التحكم أولًا |
| `400` | `opted_out` / `blocked` | ألغى العميل الاشتراك أو هو محظور |
| `400` | `sample_contact` | لا تُرسل رسائل إلى جهات الاتصال التجريبية |
| `400` | `invalid_phone` | الرقم غير صالح |
| `400` | `not_cloud` / `no_instance` | رقم النموذج ليس رقم WhatsApp Cloud API |
| `400` | `no_services` | لا توجد خدمات نشطة في نموذج الحجز |
| `403` | `plan_limit` | بلغت حد الرسائل الشهري |
| `404` | `contact_not_found` / `not_found` | جهة اتصال أو نموذج غير معروف |
| `502` | `send_failed` | لم يقبل واتساب الرسالة (يحتوي `error` على سبب ميتا) |

## قراءة الإجابات

```
GET /api/v1/whatsapp-flows/responses?flow_id=…&since=2026-12-01T00:00:00Z&limit=50
```

| المعامل | الوصف |
|---|---|
| `flow_id` | اختياري: نموذج واحد |
| `status` | `responded` (افتراضي) أو `sent` أو `failed` أو `all` |
| `since` | اختياري: تاريخ ISO، عمليات الإرسال المنشأة منذ ذلك الوقت |
| `limit` | من 1 إلى 200، الافتراضي 50 |

`200 OK`

```json
{
  "responses": [
    {
      "id": "c7b6a5d4-3e2f-4a1b-8c9d-0e1f2a3b4c5d",
      "flow_id": "8d4f2c1a-6b3e-4f7a-9c2d-1e0f3a4b5c6d",
      "contact_id": "5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c",
      "phone": "966551230001",
      "status": "responded",
      "response": {
        "name": "نورة القحطاني",
        "starts_at": "2026-12-15T07:30:00.000Z",
        "notes": "الزيارة الأولى",
        "raw": { "kind": "booking", "service": "…", "slot": "…", "name": "نورة القحطاني", "notes": "الزيارة الأولى" }
      },
      "result": { "appointment_id": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" },
      "responded_at": "2026-12-11T10:05:12.000Z",
      "created_at": "2026-12-11T10:02:41.000Z"
    }
  ]
}
```

يوضح `result` ما أنشأته الإجابة:

| الحقل | متى |
|---|---|
| `appointment_id` | نموذج الحجز: تم حجز الموعد |
| `deal_id` | طلب عرض السعر: أُنشئت الصفقة |
| `error` و`alternatives` | تعذّر إكمال الإجابة (مثلًا حُجز الوقت؛ يحتوي `alternatives` على الأوقات المتاحة التي أُرسلت إلى العميل) |

تحتوي إجابات طلب عرض السعر على `product` و`quantity` و`budget` و`deadline` و`notes` و`name` و`email` و`custom` (حقول CRM المخصصة حسب المفتاح)، بحسب الحقول التي يطلبها النموذج.
