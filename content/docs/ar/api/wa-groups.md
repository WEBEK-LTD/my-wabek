---
title: "مجموعات واتساب"
description: "GET /api/v1/wa-groups وPOST /api/v1/wa-groups/{id}/send — عرض مجموعات واتساب لأرقام واتساب ويب ونشر رسالة في مجموعة."
section: api
order: 19
slug: api/wa-groups
---

# مجموعات واتساب

```
GET   /api/v1/wa-groups
POST  /api/v1/wa-groups/{id}/send
```

اعرض المجموعات التي تنتمي إليها أرقام واتساب ويب (QR) وانشر فيها من أنظمتك، بقواعد صندوق المجموعات نفسها. الإعداد والمزامنة: [مجموعات وقنوات واتساب](/docs/guides/whatsapp-groups).

> **ملاحظة:** المجموعات متاحة بدءًا من باقة **Starter**. تحصل الباقات الأخرى على ‎`403` ‏`plan_feature` ‏(`feature: "allow_wa_groups"`). الأرقام المتصلة عبر Cloud API ليس لها مجموعات.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| ‎`GET /api/v1/wa-groups` | `contacts:read` |
| ‎`POST /api/v1/wa-groups/{id}/send` | `send` |

يحتاج أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم إلى قسم **القنوات** (عرض لـ `GET`، تعديل لـ `POST`) ولا يرون إلا الأرقام المسموح لهم باستخدامها.

## عرض المجموعات

‎`GET /api/v1/wa-groups` — المجموعات كما في آخر مزامنة (اضغط **مزامنة المجموعات** في **إدارة العملاء ← مجموعات واتساب**)، الأحدث نشاطًا أولًا.

| المعامل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `instance_id` | uuid | لا | مجموعات هذا الرقم فقط |
| `include_left` | منطقي | لا | ‏`1` يعرض أيضًا المجموعات التي غادرها الرقم |
| `q` | نص | لا | اسم المجموعة يحتوي على |
| `page` | عدد صحيح | لا | الافتراضي `1` |
| `limit` | عدد صحيح | لا | من 1 إلى 100، الافتراضي `50` |

```json
{
  "instances": [{ "id": "b7e0…", "phone_number": "966501234567", "name": "Sales", "status": "connected" }],
  "daily_cap": 200,
  "groups": [
    {
      "id": "3d41…",
      "instance_id": "b7e0…",
      "jid": "120363041234567890@g.us",
      "subject": "VIP customers",
      "description": null,
      "size": 148,
      "is_admin": true,
      "announce": true,
      "can_post": true,
      "left": false,
      "last_message_at": "2026-12-10T18:02:00.000Z",
      "synced_at": "2026-12-10T09:00:00.000Z"
    }
  ],
  "pagination": { "page": 1, "limit": 50, "total": 1, "has_more": false }
}
```

‏`announce` = النشر للمشرفين فقط؛ وتكون `can_post` ‏`false` إذا كانت المجموعة للمشرفين فقط ورقمك ليس مشرفًا. ‏`daily_cap` هو عدد رسائل المجموعات التي يرسلها كل رقم في اليوم (بتوقيت UTC).

## الإرسال إلى مجموعة

‎`POST /api/v1/wa-groups/{id}/send` — ‏`{id}` هو `id` المجموعة من القائمة.

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `text` | نص | نعم (أو `media_url`) | حتى 4096 حرفًا؛ وهو التعليق مع الوسائط |
| `media_url` | رابط https | لا | صورة أو فيديو أو صوت أو مستند |
| `media_type` | نص | لا | ‏`image` أو `video` أو `audio` أو `document` (الافتراضي) |
| `media_mime_type` | نص | لا | مثل `application/pdf` |
| `media_filename` | نص | لا | اسم الملف الظاهر للمستندات |

```bash
curl -X POST https://waabek.com/api/v1/wa-groups/3d41…/send \
  -H "X-API-Key: $WABEK_KEY" -H "Content-Type: application/json" \
  -d '{"text":"New arrivals are in store today."}'
```

```json
{ "success": true, "id": "e81f…", "message_id": "3EB0C4…", "group_id": "3d41…" }
```

تُحفظ الرسالة أيضًا في صندوق المجموعات.

> **تحذير:** نشر الرسالة نفسها في مجموعات كثيرة بسرعة قد يعرّض رقم واتساب ويب للتقييد. للإرسال إلى عدة مجموعات استخدم **إرسال إلى المجموعات** في **إدارة العملاء ← مجموعات واتساب**، الذي يخدم مجموعة واحدة كل مرة بفاصل 8–15 ثانية.

## الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| 400 | `invalid_id` | معرّف المجموعة ليس uuid |
| 400 | `text_required` / `text_too_long` / `invalid_media` | لا شيء للإرسال، أو نص أطول من 4096 حرفًا، أو رابط وسائط ليس https |
| 403 | `plan_feature` | باقتك لا تشمل مجموعات واتساب |
| 404 | `not_found` | مجموعة غير معروفة، أو رقم لا يُسمح لك باستخدامه |
| 409 | `not_in_group` | غادر الرقم المجموعة |
| 409 | `admins_only` | النشر في هذه المجموعة للمشرفين فقط |
| 409 | `not_connected` / `session_missing` | الرقم غير متصل |
| 429 | `daily_cap` | بلغ الرقم الحد اليومي لرسائل المجموعات |
| 502 | `send_failed` | لم يقبل واتساب الرسالة |
