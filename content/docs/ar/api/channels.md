---
title: "القنوات"
description: "GET /api/v1/channels/accounts وPOST /api/v1/channels/messages — عرض حسابات إنستغرام وماسنجر وتيليجرام وSMS والبريد المتصلة والإرسال عبرها."
section: api
order: 15
slug: api/channels
---

# القنوات

```
GET   /api/v1/channels/accounts
POST  /api/v1/channels/messages
```

أرسل عبر القنوات المتصلة في **إدارة العملاء ← القنوات** (إنستغرام، ماسنجر، تيليجرام، SMS، البريد) بقواعد صندوق المحادثات نفسها. تبقى رسائل واتساب عبر [‎`/api/v1/send`](/docs/api/send-message).

> **ملاحظة:** القنوات متاحة في باقتي **Pro** و**Business**. تحصل الباقات الأخرى على ‎`403` ‏`plan_feature`. الإعداد: [إنستغرام وماسنجر وتيليجرام وSMS والبريد في صندوق المحادثات](/docs/guides/channels).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST) |

## عرض الحسابات

‎`GET /api/v1/channels/accounts` — الصلاحية `contacts:read`.

```json
{
  "accounts": [
    { "id": "8b9f…", "channel": "telegram", "provider": "telegram", "name": "Support bot", "external_id": "7012345678", "status": "active", "last_inbound_at": "2026-12-10T09:12:00Z", "created_at": "2026-12-01T10:00:00Z" }
  ]
}
```

## إرسال رسالة

‎`POST /api/v1/channels/messages` — الصلاحية `send`.

| الحقل | النوع | |
|---|---|---|
| `conversation_id` | uuid | الرد في محادثة قناة موجودة |
| `channel_account_id` + `contact_id` | uuid | بدل `conversation_id`: لـ SMS والبريد فقط — يبدأ محادثة جهة الاتصال أو يكملها (رقمها أو بريدها) |
| `text` | نص | حتى 1000 (إنستغرام) و2000 (ماسنجر) و4096 (تيليجرام) و1600 (SMS) حرف |
| `media_url` | رابط https | اختياري (ليس لـ SMS) |
| `media_type` | `image` \| `video` \| `audio` \| `document` | مع `media_url` |

```bash
curl -X POST https://waabek.com/api/v1/channels/messages \
  -H "X-API-Key: $WABEK_KEY" -H "Content-Type: application/json" \
  -d '{"channel_account_id":"8b9f…","contact_id":"c1d2…","text":"Your order has shipped."}'
```

```json
{ "success": true, "id": "4c0e…", "conversation_id": "a7f3…" }
```

## الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| 400 | `invalid_target` | لم يُرسل `conversation_id` ولا `channel_account_id` + `contact_id` |
| 400 | `no_identity` | لا يمكن الوصول إلى جهة الاتصال عبر هذه القناة (في إنستغرام وماسنجر وتيليجرام يجب أن يكتب العميل أولًا) |
| 400 | `too_long` / `no_attachments` / `empty` | نص أطول من حد القناة، أو وسائط في SMS، أو لا شيء للإرسال |
| 403 | `outside_window` | إنستغرام / ماسنجر: مرّت أكثر من 7 أيام على آخر رسالة للعميل |
| 403 | `opted_out` | SMS لجهة اتصال ألغت الاشتراك |
| 403 | `account_disabled` | حساب القناة متوقف مؤقتًا |
| 403 | `plan_feature` | باقتك لا تشمل القنوات |
| 502 | `provider_error` | رفضت القناة الرسالة (السبب في `detail`) |

تصل الرسائل الجديدة على هذه القنوات أيضًا إلى الويب هوك الصادر الخاص بك كـ `message_received` / `message_sent` مع `channel` و`channel_account_id`.
