---
title: "نماذج الموقع"
description: "GET/POST /api/v1/lead-forms — عرض نماذج موقعك وقراءة إرسالاتها وإرسال إرسالات من خادمك."
seo_description: "اقرأ نماذج موقعك وصدّر إرسالاتها عبر /api/v1/lead-forms، أو أرسل بيانات عميل محتمل من خادمك مباشرة عندما لا يمكن تحميل سكربت WABEK."
section: api
order: 15
slug: api/lead-forms
---

# نماذج الموقع

```
GET   /api/v1/lead-forms
GET   /api/v1/lead-forms/{id}
GET   /api/v1/lead-forms/{id}/submissions
POST  /api/v1/lead-forms/{id}/submissions
```

اقرأ نماذج الموقع التي صممتها في **إدارة العملاء ← التقاط العملاء من الموقع**، وصدّر إرسالاتها، أو أرسل إرسالًا من خادمك (مثلًا من نموذج في موقع لا يمكنه تحميل سكربت WABEK). الإرسال عبر الواجهة البرمجية يُعالَج تمامًا مثل الإرسال من الموقع: جهة الاتصال (المصدر **نموذج**)، والوسوم، والحقول المخصصة، والملاحظة، والصفقة، ورسالة الترحيب على واتساب عندما تكون `consent` بقيمة `true`.

> **ملاحظة:** نماذج الموقع متاحة من باقة **Starter**. الباقات الأخرى تحصل على `403` `plan_feature`. طريقة تصميم النماذج: [جذب العملاء من موقعك](/docs/guides/lead-capture).

`{id}` هو `id` النموذج (UUID) أو `public_id` (القيمة في `data-wabek-form`).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` | `contacts:read` |
| `POST` | `contacts:write` (الإرسالات تنشئ جهات اتصال أو تحدّثها) |

المفاتيح ذات الصلاحية الكاملة تعمل لكل الطلبات. أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم يحتاجون إلى قسم **نماذج الموقع وزر واتساب ودردشة الموقع ونماذج واتساب التفاعلية** (عرض لـ`GET`، وتعديل لـ`POST`).

## عرض النماذج

```
GET /api/v1/lead-forms?active=true
```

| المعامل | الوصف |
|---|---|
| `active` | `true` = النماذج النشطة فقط، `false` = المتوقفة فقط. احذفه لعرض الكل |

`200 OK`

```json
{
  "forms": [
    {
      "id": "6f1c2a9e-3b4d-4c5e-8f70-112233445566",
      "public_id": "Hq3ZkP7aLm2Rt9",
      "name": "Free quote — homepage",
      "fields": [
        { "key": "name", "label": "Full name", "type": "text", "required": true, "placeholder": "", "options": [], "map": "name" },
        { "key": "phone", "label": "WhatsApp number", "type": "phone", "required": true, "placeholder": "", "options": [], "map": "phone" },
        { "key": "service", "label": "Service", "type": "select", "required": true, "placeholder": "", "options": ["Deep cleaning", "Office cleaning"], "map": "field:service" },
        { "key": "message", "label": "Anything else?", "type": "textarea", "required": false, "placeholder": "", "options": [], "map": "note" }
      ],
      "create_deal": true,
      "pipeline_id": "0d5e3c1a-8b7f-4e2d-9c6b-5a4f3e2d1c0b",
      "stage_id": null,
      "deal_title": null,
      "tags": ["website"],
      "welcome_enabled": true,
      "welcome_text": "Hi {name}, thanks for your request!",
      "instance_id": "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
      "consent_text": null,
      "submit_label": "Get my quote",
      "success_message": null,
      "redirect_url": null,
      "style": { "color": "#12B5BE", "radius": 12, "theme": "light", "language": "auto" },
      "is_active": true,
      "submissions_count": 128,
      "last_submission_at": "2026-12-11T09:42:10.000Z",
      "created_at": "2026-10-02T08:00:00.000Z",
      "updated_at": "2026-12-01T12:30:00.000Z"
    }
  ]
}
```

`type` للحقل واحد من `text` و`email` و`phone` و`textarea` و`select` و`number` و`date` و`checkbox`. ‏`map` هو مكان حفظ الإجابة: `name` أو `phone` أو `email` أو `note` أو `none` (في الإرسال فقط) أو `field:<مفتاح الحقل المخصص>`.

## نموذج واحد

```
GET /api/v1/lead-forms/{id}
```

`200 OK` ← `{ "form": { … } }` (الكائن نفسه أعلاه). ‏`404` `not_found` إذا لم يكن النموذج في حسابك.

## عرض الإرسالات

```
GET /api/v1/lead-forms/{id}/submissions?limit=50&before=2026-12-01T00:00:00Z
```

| المعامل | الوصف |
|---|---|
| `limit` | من 1 إلى 100، الافتراضي 50 |
| `before` | تاريخ ISO: الإرسالات التي أُنشئت قبله فقط. مرّر `next_before` من الصفحة السابقة للمتابعة |

`200 OK`

```json
{
  "submissions": [
    {
      "id": "9e8d7c6b-5a4f-4e3d-2c1b-0a9f8e7d6c5b",
      "form_id": "6f1c2a9e-3b4d-4c5e-8f70-112233445566",
      "contact_id": "3c2b1a09-8f7e-4d6c-5b4a-392817161514",
      "deal_id": "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d",
      "data": { "name": "Layla Mansour", "phone": "971551112233", "service": "Deep cleaning", "message": "Saturday morning if possible" },
      "utm": { "utm_source": "google", "utm_campaign": "spring", "referrer": "www.google.com" },
      "page_url": "https://example.com/",
      "referrer": "https://www.google.com/",
      "consent": true,
      "welcome_status": "sent",
      "created_at": "2026-12-11T09:42:10.000Z"
    }
  ],
  "next_before": null
}
```

`welcome_status`: ‏`none` (لا توجد رسالة ترحيب)، `sent` (أُرسلت)، `failed` (لم تُسلَّم) أو `skipped` (بلا موافقة، أو الرقم غير متصل، أو ألغى الاشتراك، أو استلم ترحيبًا خلال آخر 24 ساعة). تكون `contact_id` بقيمة `null` عند بلوغ حد جهات الاتصال في باقتك.

## إرسال إرسال

```
POST /api/v1/lead-forms/{id}/submissions
```

```json
{
  "values": {
    "name": "Omar Haddad",
    "phone": "+971 56 222 3344",
    "service": "Office cleaning",
    "message": "Two floors, weekly"
  },
  "consent": false,
  "page_url": "https://example.com/offices?utm_source=newsletter",
  "referrer": "https://mail.example.net/",
  "utm": { "utm_campaign": "december" }
}
```

| الحقل | الوصف |
|---|---|
| `values` | الإجابات حسب `key` الحقل (نصوص أو أرقام أو قيم منطقية؛ حتى 40 مفتاحًا). المفاتيح غير المعروفة تُتجاهل |
| `consent` | `true` فقط إذا وافق الشخص على استلام رسالة واتساب. الافتراضي `false` |
| `page_url` و`referrer` | اختياريان. تُقرأ معاملات `utm_*` من `page_url` تلقائيًا |
| `utm` | اختياري: `utm_source` و`utm_medium` و`utm_campaign` و`utm_term` و`utm_content` (تتقدم على قيم `page_url`) |

`201 Created`

```json
{ "submission": { "id": "…", "contact_id": "…", "deal_id": null, "welcome_status": "skipped" } }
```

يجب أن تتضمن أرقام الهاتف رمز الدولة. يُتحقق من القيم مقابل النموذج تمامًا كما في الموقع.

## تصدير الإرسالات (CSV)

`GET /api/v1/lead-forms/export` — يحتاج `contacts:read`.

| المعامل | الوصف |
|---|---|
| `forms` | اختياري. معرّفات النماذج مفصولة بفواصل (حتى 50). إن تُرك: كل نماذج الحساب |
| `from`، `to` | اختياري. أيام بصيغة `YYYY-MM-DD` (بتوقيت UTC، شاملة الطرفين). حتى 366 يومًا لكل تصدير |
| `format` | اختياري. `json` يُرجع `{ "submissions": [...], "truncated": false }` بدل الملف |

```bash
curl -H "X-API-Key: $WABEK_KEY" \
  "https://waabek.com/api/v1/lead-forms/export?forms=8c1d…,4f0a…&from=2026-11-01&to=2026-11-30" -o leads.csv
```

`200 OK` مع `Content-Type: text/csv` (UTF-8 مع BOM ليعرض Excel العربية بشكل صحيح). الأحدث أولًا، حتى 20,000 صف؛ إن طابق أكثر يُضاف الترويسة `X-Export-Truncated: 1` — ضيّق التواريخ. يعطي `X-Export-Rows` عدد الصفوف.

الأعمدة: `submitted_at` و`form` و`contact_name` و`contact_phone` و`contact_email` و`consent` و`welcome_status` و`page_url` و`referrer` ومفاتيح `utm_*`، ثم عمود لكل حقل في النموذج (باسم الحقل؛ الحقول المشتركة بين النماذج تتشارك عمودًا)، ثم `contact_id` و`deal_id` و`form_id`. الخلايا التي تبدأ بـ `=` أو `+` أو `-` أو `@` تُسبق بـ `'` كي لا تنفذها الجداول كصيغ.

الأخطاء: `400 invalid_form` / `invalid_date` / `range_too_long` / `too_many_forms`، و`404 not_found` (معرّف نموذج ليس في حسابك).

التصدير نفسه متاح في لوحة التحكم: **جمع العملاء → النماذج → تصدير CSV**.

## الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| `400` | `invalid` | جسم الطلب ليس JSON بالشكل المتوقع |
| `400` | `invalid_fields` | إجابة أو أكثر غير صالحة؛ يسردها `fields`، مثل `{ "phone": "invalid_phone", "service": "not_an_option" }` |
| `401` | — | مفتاح API مفقود أو غير صالح |
| `403` | `permission_denied` | المفتاح لا يملك `contacts:read` / `contacts:write` |
| `403` | `plan_feature` | باقتك لا تتضمن نماذج الموقع |
| `404` | `not_found` | لا يوجد نموذج كهذا في حسابك |
| `409` | `form_inactive` | النموذج متوقف |
| `429` | `rate_limited` | طلبات كثيرة (100 في الدقيقة لكل مفتاح) |

رموز أخطاء الحقول: `required` و`too_long` و`invalid_email` و`invalid_phone` و`invalid_number` و`invalid_date` و`not_an_option` و`invalid_value`.

## نقاط النهاية العامة التي يستخدمها سكربت الموقع

يتواصل السكربت `https://waabek.com/embed/wabek.js` مع `/api/public/site/*` (الإعدادات والنموذج والإرسال والأحداث والدردشة). هذه النقاط مخصصة لمتصفحات زوار موقعك فقط: لا تحتاج مفتاح API، ومحدودة المعدل لكل زائر، ولا تُرجع إلا ما يحتاجه الزائر. استخدم الواجهة أعلاه للتكامل بين الخوادم.
