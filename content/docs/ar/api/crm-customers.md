---
title: "إدارة العملاء: العملاء والمهام والملاحظات"
description: "/api/v1/crm — قراءة مرحلة العميل ومصدره ودرجة اهتمامه وحقوله المخصصة وتحديثها، وإدارة المهام والملاحظات."
seo_title: "واجهة العملاء والمهام والملاحظات"
section: api
order: 14
slug: api/crm-customers
---

# إدارة العملاء: العملاء والمهام والملاحظات

تتيح نقاط CRM للأنظمة الأخرى (متجرك، نماذج موقعك، أدواتك الداخلية) العمل على بيانات العملاء نفسها التي يراها فريقك في **إدارة العملاء ← العملاء**.

- المصادقة: مفتاح API في الترويسة `X-API-Key` (أو `Authorization: Bearer <key>`) كما في كل نقاط `/api/v1`.
- صلاحيات المفتاح: `contacts:read` لطلبات `GET`، و`contacts:write` لطلبات `POST` و`PATCH` و`DELETE`.
- الباقة: إدارة العملاء متاحة ابتداءً من باقة **Starter**. بدونها تعيد كل النقاط `403` مع `code: "plan_feature"`.
- حد الطلبات: 100 طلب في الدقيقة لكل مفتاح (مشترك مع بقية `/api/v1`).

## ملف العميل

```
GET   /api/v1/crm/contacts/{id_or_phone}
PATCH /api/v1/crm/contacts/{id_or_phone}
```

`{id_or_phone}` هو معرّف جهة الاتصال، أو رقم الهاتف بالصيغة الدولية (أرقام فقط، مثل `966500000000`).

### الاستجابة

```json
{
  "contact": {
    "id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    "phone": "966500000000",
    "name": "سارة",
    "email": "sara@example.com",
    "tags": ["vip"],
    "lifecycle_stage": "customer",
    "lifecycle_changed_at": "2026-12-01T10:00:00.000Z",
    "source": "store",
    "source_detail": { "store": "wix", "order_id": "1042" },
    "lead_score": 72,
    "lead_score_updated_at": "2026-12-10T08:00:00.000Z",
    "owner_id": null,
    "fields": { "tier": "Gold", "renewal_date": "2027-01-15" },
    "opted_out": false,
    "is_blocked": false,
    "created_at": "2026-10-01T12:00:00.000Z",
    "updated_at": "2026-12-10T08:00:00.000Z"
  },
  "fields": [
    { "key": "tier", "label": "الفئة", "type": "select", "options": ["Gold", "Silver"], "currency": null },
    { "key": "renewal_date", "label": "تاريخ التجديد", "type": "date", "options": [], "currency": null }
  ]
}
```

| الحقل | الوصف |
|---|---|
| `lifecycle_stage` | `lead` (عميل محتمل)، `qualified` (مؤهَّل)، `customer` (عميل)، `repeat` (عميل متكرر)، `vip` أو `at_risk` (معرّض للفقد) |
| `source` | من أين جاء العميل أول مرة: `manual` أو `import` أو `campaign_link` أو `ad` أو `form` أو `store` أو `whatsapp` أو `api` أو `other` (‏`null` إن لم يُعرف) |
| `lead_score` | من `0` إلى `100` حسب تفاعل العميل (باقة Pro). القواعد معروضة في *إدارة العملاء ← الإعدادات* |
| `fields` | قيم الحقول المخصصة (وهي نفسها متغيرات الرسائل `{key}`) |
| `fields[]` (في المستوى الأعلى) | تعريفات الحقول المخصصة ذات الأنواع |

### التحديث

```json
PATCH /api/v1/crm/contacts/966500000000
{
  "lifecycle_stage": "vip",
  "fields": { "tier": "Gold", "renewal_date": "2027-01-15", "old_field": null },
  "source": "form",
  "source_detail": { "form": "نموذج التواصل في الموقع" }
}
```

| الحقل | النوع | الوصف |
|---|---|---|
| `lifecycle_stage` | نص | المرحلة الجديدة، وتُسجَّل في سجل العميل |
| `owner_id` | نص أو null | مستخدم من حسابك (المالك أو عضو في الفريق) مسؤول عن العميل |
| `fields` | كائن | القيم المطلوب تعيينها؛ `null` أو `""` يحذف القيمة. تُتحقق الحقول ذات الأنواع: الأرقام، والتواريخ بصيغة `YYYY-MM-DD`، وأحد الخيارات في حقل الاختيار، ورابط `https://` للملفات |
| `source` و`source_detail` | نص وكائن | يُحفظان فقط إن لم يكن للعميل مصدر بعد (المصدر الأول هو المعتمد) |

الأخطاء: `400 invalid_fields` مع كائن `fields` يحدد كل مفتاح خاطئ (`not_a_number` أو `not_a_date` أو `not_an_option` أو `not_a_url`)، و`404 not_found`.

## المهام

```
GET    /api/v1/crm/tasks
POST   /api/v1/crm/tasks
GET    /api/v1/crm/tasks/{id}
PATCH  /api/v1/crm/tasks/{id}
DELETE /api/v1/crm/tasks/{id}
```

مرشحات `GET /api/v1/crm/tasks`: ‏`status` (`open` أو `done` أو `cancelled`)، و`assignee_id`، و`contact_id`، و`deal_id`، و`due_before` (تاريخ ووقت ISO)، و`limit` (من 1 إلى 200، الافتراضي 100)، و`page` (الافتراضي 1). تأتي المهام المفتوحة الأقرب استحقاقًا أولًا. الاستجابة: `{ "tasks": […], "total": 240, "page": 1, "limit": 100 }`.

```json
POST /api/v1/crm/tasks
{
  "title": "الاتصال بسارة بخصوص التجديد",
  "description": "طلبت السعر السنوي.",
  "priority": "high",
  "due_at": "2026-12-12T10:00:00Z",
  "remind_at": "2026-12-12T09:30:00Z",
  "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f"
}
```

| الحقل | النوع | الوصف |
|---|---|---|
| `title` | نص | مطلوب، حتى 200 حرف |
| `priority` | نص | `low` أو `normal` (الافتراضي) أو `high` أو `urgent` |
| `due_at` | تاريخ ووقت ISO | موعد الاستحقاق |
| `remind_at` | تاريخ ووقت ISO | وقت تذكير المسؤول (في لوحة التحكم وبإشعار على الجوال وبالبريد). الافتراضي هو `due_at` إذا لم تُرسل هذا الحقل، و`null` يعني بدون تذكير |
| `assignee_id` | نص | مستخدم من حسابك. الافتراضي: مالك الحساب |
| `contact_id` و`deal_id` | نص | العميل أو الصفقة المرتبطة |

يقبل `PATCH` الحقول نفسها إضافةً إلى `status`. تعيين `remind_at` جديد يعيد إرسال التذكير في ذلك الوقت. وإذا تغيّر `due_at` وحده ينتقل معه التذكير الذي كان على موعد الاستحقاق القديم، ويبقى التذكير الذي له وقت خاص كما هو، وتبقى المهمة التي بلا تذكير بلا تذكير.

الاستجابة (`201` عند الإنشاء و`200` في غير ذلك):

```json
{
  "task": {
    "id": "5f3c…",
    "title": "الاتصال بسارة بخصوص التجديد",
    "description": "طلبت السعر السنوي.",
    "status": "open",
    "priority": "high",
    "due_at": "2026-12-12T10:00:00.000Z",
    "remind_at": "2026-12-12T09:30:00.000Z",
    "assignee_id": "0f9e8d7c-…",
    "contact_id": "b6d8f0c2-…",
    "deal_id": null,
    "conversation_id": null,
    "completed_at": null,
    "created_at": "2026-12-10T08:00:00.000Z",
    "updated_at": "2026-12-10T08:00:00.000Z"
  }
}
```

## الملاحظات

```
GET  /api/v1/crm/notes?contact_id={id}      (أو ?deal_id={id})
POST /api/v1/crm/notes
```

```json
POST /api/v1/crm/notes
{ "contact_id": "b6d8f0c2-…", "body": "يفضّل واتساب بعد السادسة مساءً." }
```

الملاحظات داخلية ولا يراها العملاء. للإشارة إلى عضو في الفريق اكتب `@[الاسم](user-id)`؛ وسيصله إشعار في لوحة التحكم وعلى جواله. يعيد `GET` أحدث 100 ملاحظة.
