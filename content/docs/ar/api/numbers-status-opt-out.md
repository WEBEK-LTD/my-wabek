---
title: "الأرقام وحالة الرسالة وإلغاء الاشتراك"
description: "GET /api/v1/instances وGET /api/v1/message-status وPOST /api/v1/contacts-opt-out — عرض أرقامك، ومعرفة حالة رسالة مرسلة، وتسجيل إلغاء الاشتراك."
section: api
order: 5
slug: api/numbers-status-opt-out
---

# الأرقام وحالة الرسالة وإلغاء الاشتراك

ثلاث نقاط صغيرة تكمّل [إرسال رسالة](/docs/api/send-message). تتطلب باقة تشمل الوصول إلى API والترويسة المعتادة `X-API-Key`.

## عرض أرقامك

```
GET /api/v1/instances
```

الصلاحية `send`. استخدم قيمة `id` من الاستجابة في `instance_id` عند الإرسال. الرقم الأقدم أولًا.

```json
{
  "instances": [
    {
      "id": "3f1c2a7e-0000-4000-8000-000000000000",
      "display_name": "Shop",
      "phone_number": "966500000000",
      "status": "connected",
      "instance_type": "cloud_api",
      "is_default": true,
      "created_at": "2026-11-16T10:00:00.000Z"
    }
  ]
}
```

قيمة `instance_type` هي `cloud_api` أو `wa_web`. ولا يستطيع الإرسال إلا رقم حالته `connected`.

## حالة رسالة

```
GET /api/v1/message-status?id=wamid.HBgMOTY2NTAwMDAwMDAw…
```

الصلاحية `send`. قيمة `id` هي `message_id` التي وصلتك عند إرسال الرسالة، أو `messageId` الخاصة [برمز تحقق](/docs/api/send-otp).

```json
{ "id": "wamid.HBgMOTY2NTAwMDAwMDAw…", "status": "delivered", "error": null }
```

تنتقل `status` من `sent` إلى `delivered` ثم `read`، أو تصبح `failed` مع السبب في `error`. لتصلك التغييرات دون أن تسأل، اشترك في حدث `message_status` من [Webhooks الصادرة](/docs/api/outgoing-webhooks).

## إلغاء اشتراك عميل أو إعادته

```
POST /api/v1/contacts-opt-out
```

الصلاحية `contacts:write`. مثلًا عندما يلغي العميل خيار واتساب في صفحة الدفع لديك.

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `phone` | string | نعم | الرقم مع رمز الدولة |
| `opted_out` | boolean | لا | `true` (الافتراضي) يلغي الاشتراك، و`false` يعيده |

```json
{ "success": true, "opted_out": true }
```

إذا لم يكن الرقم من جهات اتصالك فسيُضاف حتى يُحفظ إلغاء الاشتراك. ولا يُطلق الـ Webhook ‏`opt_out` / `opt_in` إلا إذا تغيّر شيء فعلًا.

## الأخطاء

| الحالة | `error` أو `code` | المعنى |
|---|---|---|
| `400` | `id required` أو `phone required` أو `invalid_phone` | قيمة ناقصة أو خاطئة |
| `401` | `Invalid API key` | مفتاح غير صالح |
| `403` | `plan_no_api` أو `permission_denied` أو `plan_limit` | لا وصول إلى API، أو صلاحية ناقصة، أو بلغت حد جهات الاتصال |
| `404` | `Message not found` | لا توجد رسالة مرسلة بهذا المعرّف في حسابك |
| `429` | `rate_limited` | تجاوزت حد الطلبات |

## مثال

```bash
curl -X POST https://waabek.com/api/v1/contacts-opt-out \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "phone": "966500000000", "opted_out": true }'
```
