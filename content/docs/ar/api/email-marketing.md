---
title: "التسويق بالبريد الإلكتروني"
description: "GET /api/v1/email-marketing/campaigns والجمهور وقائمة الحظر وPOST /api/v1/email-marketing/send — قراءة إحصاءات الحملات وإدارة الجمهور وقائمة الحظر وإرسال رسالة تسويقية واحدة."
seo_description: "واجهة التسويق بالبريد: اقرأ إحصاءات الحملات، وأدِر الجمهور وقائمة الحظر من أنظمتك، وأرسل رسالة تسويقية واحدة عبر مزوّد بريدك."
section: api
order: 18
slug: api/email-marketing
---

# التسويق بالبريد الإلكتروني

```
GET     /api/v1/email-marketing/campaigns
GET     /api/v1/email-marketing/campaigns/{id}
GET     /api/v1/email-marketing/audience
POST    /api/v1/email-marketing/audience
DELETE  /api/v1/email-marketing/audience
GET     /api/v1/email-marketing/suppressions
POST    /api/v1/email-marketing/suppressions
DELETE  /api/v1/email-marketing/suppressions
POST    /api/v1/email-marketing/send
```

اقرأ حملاتك ونتائجها، وأبقِ الجمهور وقائمة الحظر متزامنين مع أنظمتك، وأرسل رسالة تسويقية واحدة لشخص واحد عبر مزوّد بريدك الخاص. كيف تعمل الحملات: [التسويق بالبريد الإلكتروني](/docs/guides/email-marketing).

> **ملاحظة:** التسويق بالبريد متاح في باقتي **Pro** و**Business**. تحصل الباقات الأخرى على ‎`403` ‏`plan_feature` ‏(`feature: "allow_email_marketing"`).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST وDELETE ذات المحتوى) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` للحملات والجمهور وقائمة الحظر | `contacts:read` |
| `POST` / `DELETE` للجمهور وقائمة الحظر | `contacts:write` |
| `POST /send` | `send` |

يحتاج أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم إلى قسم **التسويق بالبريد** (عرض لـ `GET`، تعديل لغيره). ينطبق الحد المعتاد: 100 طلب في الدقيقة لكل مفتاح ([حدود الطلبات](/docs/api/rate-limits)).

## عرض الحملات

‎`GET /api/v1/email-marketing/campaigns`

| المعامل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `status` | نص | لا | `draft` أو `scheduled` أو `sending` أو `paused_limit` أو `sent` أو `cancelled` أو `failed` |
| `page` | عدد صحيح | لا | الافتراضي `1` |
| `limit` | عدد صحيح | لا | من 1 إلى 100، الافتراضي `50` |

```json
{
  "campaigns": [
    {
      "id": "9a1c…",
      "name": "December offers",
      "subject": "Our winter sale starts today",
      "status": "sent",
      "language": "en",
      "scheduled_at": "2026-12-01T08:00:00.000Z",
      "started_at": "2026-12-01T08:00:12.000Z",
      "completed_at": "2026-12-01T08:41:03.000Z",
      "total": 4200,
      "last_error": null,
      "created_at": "2026-11-28T10:00:00.000Z",
      "updated_at": "2026-12-01T08:41:03.000Z",
      "stats": { "total": 4200, "queued": 0, "sent": 4180, "delivered": 4141, "failed": 20, "bounced": 39, "complained": 1, "unsubscribed": 12, "opened": 1730, "clicked": 402 }
    }
  ],
  "usage": { "sent_this_month": 5120, "limit": 10000 },
  "pagination": { "page": 1, "limit": 50, "total": 1, "has_more": false }
}
```

‏`usage.limit` هو الحد الشهري في باقتك (‎`-1` = بلا حد). تُحتسب الرسائل المفردة المرسلة عبر `POST /send` من الحد نفسه، ولا تظهر كحملات.

## الحملة وإحصاءاتها

يعيد ‎`GET /api/v1/email-marketing/campaigns/{id}` ‏`{ "campaign": { … }, "stats": { … } }`. وتتضمن الحملة أيضًا `preheader` و`from_name` و`audience`.

| الإحصاء | المعنى |
|---|---|
| `total` | مستلمو الحملة |
| `queued` | لم تُرسل بعد |
| `sent` | أُرسلت إلى المزوّد |
| `delivered` | ‏`sent` ناقص `bounced` (يبلّغ المزوّدون عن الارتداد لا عن كل تسليم) |
| `failed` | تعذّر إرسالها بعد إعادة المحاولات |
| `bounced` / `complained` | بلّغ عنها مزوّدك (ويُضاف العنوان إلى قائمة الحظر) |
| `unsubscribed` | استخدموا رابط إلغاء الاشتراك |
| `opened` / `clicked` | المستلمون الذين فتحوا / نقروا (دون تكرار) |

## الجمهور

جمهور الحملة هو جهات اتصالك التي لها بريد صالح ولم تُلغِ الاشتراك وليست محظورة وليست في قائمة الحظر، مضيّقًا حسب الشريحة أو الوسوم أو مرحلة دورة الحياة أو مجموعة RFM. إضافة شخص إلى جمهور وسوم تعني إضافة الوسم إلى جهة الاتصال.

### من يصل إليه الجمهور

‎`GET /api/v1/email-marketing/audience`

| المعامل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `type` | نص | لا | ‏`all` (الافتراضي) أو `segment` أو `tags` أو `lifecycle` أو `rfm` |
| `segment_id` | uuid | مع `segment` | شريحة محفوظة |
| `tags` | نص | مع `tags` | مفصولة بفواصل |
| `tag_operator` | نص | لا | ‏`any` (الافتراضي) أو `all` |
| `stages` | نص | مع `lifecycle` | مراحل دورة الحياة مفصولة بفواصل |
| `rfm` | نص | مع `rfm` | مجموعات مفصولة بفواصل: `champions` و`loyal` و`potential` و`new` و`at_risk` و`hibernating` و`lost` |
| `page` و`limit` | عدد صحيح | لا | كما سبق |

```json
{
  "audience": { "type": "tags", "tags": ["vip"], "tag_operator": "any" },
  "members": [{ "contact_id": "c1d2…", "email": "sara@example.com", "name": "Sara" }],
  "pagination": { "page": 1, "limit": 50, "total": 1, "has_more": false }
}
```

### إضافة عضو

‎`POST /api/v1/email-marketing/audience` — يجب أن تكون جهة الاتصال موجودة (أنشئها عبر [‎`POST /api/v1/contacts`](/docs/api/create-contact)).

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `contact_id` / `email` / `phone` | نص | نعم (أحدها) | لإيجاد جهة الاتصال |
| `email` | نص | لا | مع `contact_id` أو `phone`: يضبط بريد جهة الاتصال |
| `tags` | مصفوفة نصوص | لا | وسوم تُضاف (حتى 20) |

```json
{
  "success": true,
  "contact": { "id": "c1d2…", "name": "Sara", "email": "sara@example.com", "tags": ["vip", "newsletter"] },
  "added_tags": ["newsletter"],
  "eligible": true,
  "reasons": []
}
```

تكون `eligible` ‏`false` عندما لا تستطيع جهة الاتصال تلقي البريد التسويقي؛ وتذكر `reasons` السبب: `no_email` أو `opted_out` أو `blocked` أو `suppressed`.

### إزالة عضو

‎`DELETE /api/v1/email-marketing/audience` مع `contact_id` أو `email` أو `phone` (في المحتوى أو الرابط):

- مع `tags`: يزيل هذه الوسوم (‎`"action": "tags_removed"`)؛
- بدون `tags`: يضيف عنوان البريد إلى قائمة الحظر، فلا يتلقى أي بريد تسويقي (‎`"action": "suppressed"`).

## قائمة الحظر

| الطلب | المحتوى / المعاملات | الرد |
|---|---|---|
| ‎`GET /api/v1/email-marketing/suppressions` | ‏`reason` (‏`unsubscribed` أو `bounced` أو `complained` أو `manual`) و`email` و`page` و`limit` | ‏`{ suppressions: [{ email, reason, note, campaign_id, created_at }], pagination }` |
| ‎`POST /api/v1/email-marketing/suppressions` | ‏`{ "emails": ["a@example.com"], "note": "CRM sync" }` (مصفوفة أو مفصولة بفواصل، حتى 1000) | ‏`{ success, added, already, invalid }` |
| ‎`DELETE /api/v1/email-marketing/suppressions?email=a@example.com` | | ‏`{ success, removed }` — يمكن أن يتلقى العنوان الحملات من جديد |

العنوان الموجود في القائمة يحتفظ بسببه الأول، ويُحسب في `already` لا في `added`.

## إرسال رسالة واحدة

‎`POST /api/v1/email-marketing/send` — الصلاحية `send`.

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `to` | نص | نعم (أو `contact_id`) | عنوان البريد |
| `contact_id` | uuid | نعم (أو `to`) | يرسل إلى بريد جهة الاتصال |
| `subject` | نص | نعم | سطر واحد، حتى 300 حرف |
| `body` | نص | نعم | نص عادي حتى 5000 حرف؛ السطر الفارغ يبدأ فقرة جديدة |
| `name` | نص | لا | اسم المستلم (الافتراضي اسم جهة الاتصال) |
| `language` | نص | لا | ‏`en` أو `ar` أو `fr` أو `tr` لتذييل الرسالة (الافتراضي من إعدادات البريد) |

تُرسل الرسالة عبر مزوّدك بتصميمك وتذييلك ورابط إلغاء الاشتراك وترويسات `List-Unsubscribe` بنقرة واحدة، وتُحتسب من الحد الشهري المشترك مع الحملات والرحلات. تُرفض للعناوين الموجودة في قائمة الحظر ولجهات الاتصال التي ألغت الاشتراك أو المحظورة. الارتداد والشكاوى التي يبلّغ عنها مزوّدك تضيف العنوان إلى قائمة الحظر كما في الحملات. لا يُتتبع الفتح والنقر في الرسائل المفردة.

```bash
curl -X POST https://waabek.com/api/v1/email-marketing/send \
  -H "X-API-Key: $WABEK_KEY" -H "Content-Type: application/json" \
  -d '{"to":"sara@example.com","subject":"Your invoice is ready","body":"Hi Sara,\n\nYour December invoice is ready in your account."}'
```

```json
{ "success": true, "id": "5e2b…", "provider_message_id": "0100018c…", "email": "sara@example.com" }
```

## الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| 400 | `invalid_target` | لا `to` ولا `contact_id` (الإرسال)، أو لا `contact_id` ولا `email` ولا `phone` (الجمهور) |
| 400 | `invalid_email` / `no_email` | عنوان غير صالح، أو جهة اتصال بلا بريد |
| 400 | `empty` / `too_long` | الموضوع أو النص مفقود، أو تجاوز الحدود |
| 400 | `incomplete_audience` | نوع الجمهور يحتاج شريحة أو وسومًا أو مراحل أو مجموعات |
| 403 | `suppressed` | العنوان في قائمة الحظر |
| 403 | `opted_out` | جهة الاتصال ألغت الاشتراك أو محظورة |
| 403 | `plan_feature` | باقتك لا تشمل التسويق بالبريد |
| 404 | `not_found` / `contact_not_found` | حملة أو جهة اتصال غير معروفة |
| 409 | `not_configured` | أكمل إعدادات الإرسال أولًا (المزوّد واسم الشركة والعنوان البريدي) |
| 429 | `limit` | استُنفد الحد الشهري للرسائل التسويقية |
| 502 | `provider_error` | رفض مزوّدك الرسالة (السبب في `detail`) |
