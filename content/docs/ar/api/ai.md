---
title: "رؤى الذكاء الاصطناعي"
description: "GET/POST /api/v1/ai — ملخصات المحادثات والمشاعر ونية الشراء وسجل نشاط وكيل المبيعات الذكي."
seo_description: "اقرأ ما استنتجه الذكاء الاصطناعي من محادثات واتساب عبر الـ API: ملخصات مع الخطوة التالية، ومشاعر العميل ونية الشراء، وسجل نشاط وكيل المبيعات الذكي."
section: api
order: 15
slug: api/ai
---

# رؤى الذكاء الاصطناعي

```
GET  /api/v1/ai/summaries
POST /api/v1/ai/summaries
GET  /api/v1/ai/insights
GET  /api/v1/ai/agent-actions
```

اقرأ ما استخلصه الذكاء الاصطناعي من محادثات واتساب — الملخصات مع الخطوة التالية، ومزاج العميل ونية الشراء، والقيم الموجودة في المحادثة — والسجل الكامل لما قام به وكيل المبيعات الذكي. طريقة عمل الميزات: [وكيل المبيعات الذكي ورؤى الذكاء الاصطناعي](/docs/guides/ai-agent).

> **ملاحظة:** كل نقطة نهاية تحتاج إلى أن تكون ميزتها ضمن باقتك ومفعّلة للحساب: الملخصات (Starter وما فوق)، والرؤى (Pro وما فوق)، وإجراءات الوكيل (Pro وما فوق). وإلا تحصل على `403` `plan_feature` أو `409` `feature_off`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` | `contacts:read` |
| `POST` | `contacts:write` |

أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم يحتاجون إلى صلاحية قسم **CRM**. راجع [أمان مفاتيح API](/docs/security/api-keys).

## تحديد جهة الاتصال

كل طلب يحدد جهة الاتصال بـ`contact_id` (UUID) أو `phone` (بالصيغة الدولية، أرقام فقط، مثل `966501234567`). جهة اتصال غير معروفة ← `404` `not_found`.

## الملخصات

### القائمة

```
GET /api/v1/ai/summaries?phone=966501234567
```

```json
{
  "summaries": [
    {
      "id": "8c0e…",
      "contact_id": "2b1f…",
      "summary": "يريد كنبة ثلاثية رمادية للشقة الجديدة بميزانية نحو 5000 ريال مع التوصيل إلى الرياض.",
      "next_step": "أرسل عرض سعر كنبة أوسلو مع التوصيل.",
      "key_points": ["الميزانية 5000 ريال", "الرياض", "رمادي"],
      "trigger": "manual",
      "message_count": 18,
      "language": "ar",
      "created_at": "2026-12-10T09:12:44Z"
    }
  ]
}
```

أحدث 5 ملخصات كحد أقصى، الأحدث أولًا. قيمة `trigger` هي `manual` (من لوحة التحكم) أو `auto` (عند إغلاق المحادثة) أو `api`.

### إنشاء ملخص

```
POST /api/v1/ai/summaries
{ "contact_id": "2b1f…", "lang": "ar" }
```

يلخّص المحادثة الآن باللغة `lang` (`en` أو `ar` أو `fr` أو `tr`…؛ الافتراضي الإنجليزية). يعيد `201` مع `{ "summary": { … } }`. يستهلك وحدة واحدة من الحد الشهري للملخصات (`429` `quota_exceeded` عند نفاده). و`422` `no_messages` إذا لم يكتب العميل بعد.

## الرؤى

```
GET /api/v1/ai/insights?contact_id=2b1f…
```

```json
{
  "contact_id": "2b1f…",
  "insight": {
    "sentiment": "positive",
    "sentiment_score": 0.6,
    "intent": "high",
    "intent_score": 82,
    "reasons": ["سأل عن السعر وموعد التوصيل"],
    "language": "ar",
    "analyzed_at": "2026-12-10T09:14:02Z"
  },
  "field_suggestions": [
    { "id": "c71a…", "field_key": "city", "field_label": "المدينة", "value": "الرياض", "confidence": 0.94, "created_at": "2026-12-10T09:14:02Z" }
  ]
}
```

| الحقل | القيم |
|---|---|
| `sentiment` | `positive` أو `neutral` أو `negative` أو `angry` |
| `intent` | `none` أو `low` أو `medium` أو `high` |
| `field_suggestions` | قيم وُجدت في المحادثة وتنتظر قبول أحد أعضاء الفريق |

تكون `insight` بقيمة `null` إذا لم تُحلَّل المحادثة بعد. يجري التحليل تلقائيًا بعد نحو دقيقة ونصف من آخر رسالة للعميل.

## إجراءات الوكيل

```
GET /api/v1/ai/agent-actions?since=2026-12-01T00:00:00Z&kind=book
```

| المعامل | الوصف |
|---|---|
| `since` | تاريخ ووقت بصيغة ISO؛ الإجراءات منذ ذلك الوقت |
| `status` | `done` أو `pending_review` أو `approved` أو `rejected` أو `failed` أو `skipped` أو `expired` |
| `kind` | `reply` أو `set_field` أو `book` أو `send_product` أو `send_quote` أو `payment_link` أو `create_deal` أو `advance_deal` أو `handoff` أو `blocked` |
| `contact_id` | جهة اتصال واحدة فقط |
| `limit` | من 1 إلى 200 (الافتراضي 100) |

```json
{
  "actions": [
    {
      "id": "f30d…",
      "run_id": "51aa…",
      "instance_id": "9e12…",
      "contact_id": "2b1f…",
      "kind": "book",
      "status": "done",
      "payload": { "type": "book", "service_id": "77c0…", "start": "2026-12-14T09:00:00.000Z" },
      "result": { "appointment_id": "a4e9…", "status": "confirmed", "pay_url": null },
      "reason": null,
      "confidence": 0.91,
      "reply_text": null,
      "error": null,
      "reviewed_by": null,
      "reviewed_at": null,
      "created_at": "2026-12-10T09:15:30Z"
    }
  ]
}
```

إجراءات دورة واحدة للوكيل تشترك في `run_id` نفسه. إجراء `handoff` يحمل السبب في `reason` (`explicit_request` أو `vip` أو `angry` أو `low_confidence` أو `out_of_scope` أو `blocked_topic` أو `guardrail` أو `model_request` أو `injection` أو `daily_cap`)، وإجراء `blocked` يحمل الضابط الذي منعه.

## الأخطاء

| الحالة | الرمز | المعنى |
|---|---|---|
| 400 | `invalid_fields` | معامل مفقود أو غير صالح |
| 401 | — | مفتاح API غير صالح |
| 403 | `plan_feature` | باقتك لا تتضمن هذه الميزة |
| 404 | `not_found` | جهة اتصال غير معروفة |
| 409 | `feature_off` | الميزة متوقفة للحساب |
| 422 | `no_messages` | لا يوجد ما يُلخَّص بعد |
| 429 | `quota_exceeded` | بلغت الميزة حدها الشهري (أو حد الطلبات) |
| 503 | `not_migrated` / `ai_not_configured` | غير متاح على هذا الخادم بعد |
