---
title: "المكالمات وفيديوهات الذكاء الاصطناعي"
description: "GET /api/v1/voice/calls — مكالمات المساعد الهاتفي مع الملخص والنص الكامل. GET/POST /api/v1/ai-videos — إنشاء فيديو مخصّص لعميل ومتابعة حالته."
section: api
order: 42
slug: api/voice-video
---

# المكالمات وفيديوهات الذكاء الاصطناعي

```
GET   /api/v1/voice/calls
GET   /api/v1/voice/calls/{id}
GET   /api/v1/ai-videos
POST  /api/v1/ai-videos
GET   /api/v1/ai-videos/{id}
```

اقرأ المكالمات التي رد عليها المساعد الهاتفي (الملخص، وما تم الاتفاق عليه، والنص الكامل، ورابط التسجيل)، وأنشئ فيديو مخصّصًا لعميل واحد من نظامك — مثلًا بعد عملية شراء مباشرة.

> **ملاحظة:** المساعد الهاتفي والفيديوهات المخصّصة ضمن باقة **الأعمال**. الباقات الأخرى تحصل على `403` `plan_feature`. طريقة الإعداد: [المساعد الهاتفي والفيديوهات المخصّصة](/docs/guides/voice-video).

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

المفاتيح ذات الصلاحية الكاملة تعمل مع كل الطلبات. أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم يحتاجون قسم **المساعد الهاتفي وسجل المكالمات وفيديوهات الذكاء الاصطناعي** (عرض لـ `GET`، وتعديل لـ `POST`).

## قائمة المكالمات

`GET /api/v1/voice/calls?from=&to=&outcome=&number_id=&limit=`

| المعامل | ملاحظات |
|---|---|
| `from`، `to` | تواريخ ISO (وقت البداية) |
| `outcome` | `answered`، `booked`، `order`، `lead`، `forwarded`، `callback`، `voicemail`، `cap_reached`، `disabled`، `abandoned` |
| `number_id` | رقم مربوط واحد |
| `limit` | من 1 إلى 200، الافتراضي 50 (الأحدث أولًا) |

```json
{
  "calls": [{
    "id": "0b6f…", "number_id": "a1c2…", "provider": "twilio", "from": "+201001234567", "to": "+20225551234",
    "contact_id": "7d1e…", "status": "completed", "outcome": "booked", "language": "ar-EG",
    "started_at": "2026-12-14T09:12:03Z", "ended_at": "2026-12-14T09:15:10Z", "duration_seconds": 187, "billable_minutes": 4,
    "summary": "حجز المتصل قص شعر يوم الثلاثاء الساعة 4 مساءً.", "agreed": "📅 قص شعر — الثلاثاء 15 ديسمبر، 16:00",
    "appointment_id": "c9…", "order_id": null, "deal_id": null, "callback_task_id": null,
    "voicemail": false, "has_recording": true, "followup_status": "sent"
  }]
}
```

قيمة `status` هي `in_progress` أو `completed` أو `failed`. يُملأ `summary` و`agreed` بعد انتهاء المكالمة بدقيقة تقريبًا.

## مكالمة واحدة

`GET /api/v1/voice/calls/{id}` — نفس الحقول بالإضافة إلى:

| الحقل | |
|---|---|
| `transcript` | `[{ "role": "bot" \| "caller" \| "system", "text": "…", "at": "وقت ISO" }]` |
| `recording_url` | رابط صالح لمدة **15 دقيقة**، أو `null` (غير مسجّلة / لم تُحفظ بعد) |

## إنشاء فيديو مخصّص

`POST /api/v1/ai-videos`

```json
{ "template_id": "5e2a…", "phone": "+971501234567", "name": "سارة", "offer": "خصم 20% هذا الأسبوع", "send": true }
```

| الحقل | |
|---|---|
| `template_id` | قالب من **CRM ← فيديوهات الذكاء الاصطناعي ← القوالب** |
| `phone` | بالصيغة الدولية؛ يتم إيجاد جهة اتصال العميل أو إنشاؤها |
| `name` | يُستخدم لـ `{{name}}` / `{{first_name}}` |
| `offer` | اختياري، `{{offer}}` (الافتراضي: عرض القالب) |
| `send` | `true` = إرساله عبر واتساب فور جاهزيته |

الاستجابة `202`:

```json
{ "video": { "id": "e41b…", "status": "queued", "landing_url": "https://waabek.com/v/Xk3…", "ai_generated": true, "views": 0, … } }
```

تُنشأ الفيديوهات في الخلفية: `queued` ← `rendering` ← `ready` ← `sent` (أو `failed`). استعلم عن `GET /api/v1/ai-videos/{id}` (كل 30 ثانية تقريبًا)؛ وتأتي `views` و`plays` و`cta_clicks` و`first_viewed_at` من صفحة الفيديو.

## قائمة الفيديوهات

`GET /api/v1/ai-videos?campaign_id=&status=&limit=` — الأحدث أولًا، و`limit` من 1 إلى 200.

## الأخطاء

| الحالة | `code` | متى |
|---|---|---|
| 400 | `invalid_fields` | `template_id` أو `phone` أو `name` مفقود أو غير صالح |
| 403 | `plan_feature` | الحساب ليس على باقة الأعمال |
| 403 | `quota_reached` | انتهت حصة الفيديوهات لهذا الشهر (أو حدك الخاص) |
| 409 | `video_disabled` | الفيديوهات المخصّصة متوقفة في لوحة التحكم |
| 404 | | معرّف غير موجود |

انظر أيضًا [الأخطاء](/docs/api/errors) و[حدود الطلبات](/docs/api/rate-limits) (100 طلب في الدقيقة لكل مفتاح).
