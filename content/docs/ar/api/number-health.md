---
title: "صحة الأرقام"
description: "GET /api/v1/number-health — تقييم الجودة وحد المراسلة وصحة الإرسال لكل رقم واتساب."
seo_description: "اقرأ صحة كل رقم واتساب في حسابك عبر الـ API: تقييم الجودة وحد المراسلة من Meta لأرقام Cloud API، ودرجة أمان الإرسال لأرقام WhatsApp Web."
section: api
order: 14
slug: api/number-health
---

# صحة الأرقام

```
GET /api/v1/number-health
```

يعيد صحة كل رقم واتساب في حسابك: تقييم الجودة وحد المراسلة من ميتا لأرقام Cloud API، ودرجة صحة الإرسال (0–100) لأرقام واتساب ويب. تُحدَّث القيم كل ساعة وكلما أرسلت ميتا تحديثاً عن الجودة أو الحساب.

يتطلب مفتاح API بصلاحية **send** وباقة تتضمن **صحة الأرقام** (Starter فأعلى).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |

## الاستجابة

`200 OK`

```json
{
  "numbers": [
    {
      "instance_id": "3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c",
      "phone_number": "+966501234567",
      "type": "cloud_api",
      "connection_status": "connected",
      "health": "ok",
      "quality_rating": "GREEN",
      "messaging_limit_tier": "TIER_10K",
      "number_status": "CONNECTED",
      "flagged": false,
      "web_score": null,
      "last_checked_at": "2026-12-10T08:17:00.000Z"
    }
  ]
}
```

| الحقل | النوع | الوصف |
|---|---|---|
| `instance_id` | نص (UUID) | معرّف الرقم (نفس `instance_id` المستخدم في `/api/v1/send`) |
| `type` | نص | `cloud_api` أو `wa_web` |
| `health` | نص | `ok` أو `info` (بيانات غير كافية) أو `warning` أو `critical` أو `unknown` |
| `quality_rating` | نص أو null | لأرقام Cloud API: `GREEN` أو `YELLOW` أو `RED` أو `UNKNOWN` |
| `messaging_limit_tier` | نص أو null | لأرقام Cloud API: عدد المستلمين الفريدين خلال 24 ساعة، مثل `TIER_1K` و`TIER_10K` و`TIER_UNLIMITED` |
| `number_status` | نص أو null | حالة الرقم لدى ميتا، مثل `CONNECTED` و`FLAGGED` و`RESTRICTED` |
| `flagged` | منطقي | وضعت ميتا علامة تحذير على الرقم بسبب انخفاض الجودة |
| `web_score` | عدد صحيح أو null | لواتساب ويب: درجة صحة الإرسال 0–100 من الإخفاقات والحظر والردود خلال آخر 7 أيام |
| `last_checked_at` | نص أو null | آخر فحص (ISO 8601) |

## الأخطاء

| الحالة | `code` | متى |
|---|---|---|
| `401` | — | المفتاح مفقود أو غير صالح |
| `403` | `plan_feature` | باقتك لا تتضمن صحة الأرقام |
| `403` | `permission_denied` | المفتاح لا يملك صلاحية `send` |
| `429` | `rate_limited` | أكثر من 100 طلب في الدقيقة |
