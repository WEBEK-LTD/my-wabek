---
title: "Wix Automations"
description: "POST /api/webhooks/wix — استقبال طلبات HTTP من Wix Automations وإرسال إشعار واتساب حسب الحدث."
seo_description: "النقطة التي تضعها في إجراء Send HTTP request داخل Wix Automations لإرسال إشعار واتساب للعميل: الأحداث المدعومة، وحقول الطلب، والأخطاء."
section: api
order: 12
slug: api/wix-automations
---

# Wix Automations

```
POST /api/webhooks/wix
```

النقطة التي تلصقها في إجراء **Send HTTP request** داخل Wix Automations. تبني رسالة حسب الحدث وترسلها إلى العميل.

تتطلب باقة تشمل الوصول إلى API، وصلاحية `send` للمفاتيح المقصورة على بعض الصلاحيات. ولكل مفتاح 100 طلب في الدقيقة.

> **ملاحظة:** هذه ليست نقطة تطبيق WABEK على Wix App Market؛ التطبيق يُعدّ تلقائيًا ولا يحتاج إلى هذه النقطة. راجع [تكامل Wix](/docs/integrations/wix).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` |

## جسم الطلب

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `event` | string | نعم | اسم الحدث (يُقبل `type` بديلًا) |
| `customer_phone` | string | نعم | رقم العميل. البدائل: `phone`، `billing_phone`، `buyerPhone`. يُضاف إلى الرقم المحلي رمز دولة حسابك. |
| `customer_name` | string | لا | اسم العميل (أو `name`)، ويظهر الاسم الأول في الرسالة |
| `order_id` | string | لا | رقم الطلب (أو `orderId`) |
| `total` | string | لا | الإجمالي (أو `amount`) |
| `tracking_number` | string | لا | رقم التتبّع (أو `trackingNumber`) |
| `checkout_url` | string | لا | رابط السلة المتروكة (أو `cart_url`) |
| `service_name`، `event_name`، `plan_name` | string | لا | الخدمة المحجوزة أو الفعالية أو الباقة |
| `amount`، `date`، `time` | string | لا | المبلغ المعترض عليه، والتاريخ والوقت كما يظهران في الرسالة |
| `site_name` | string | لا | اسم الموقع |

### الأحداث المدعومة

كل الأحداث في [جدول الأحداث](/docs/integrations/wix#الأحداث)، مثل `order_placed` و`order_delivered` و`booking_confirmed` و`new_member` و`form_submitted`.

النص هو المحفوظ في صفحة **Wix ← الرسائل**، أو النص الافتراضي بلغة حسابك. ولا يُرسل حدث متوقف هناك. تُحذف المتغيرات التي ليست لها قيمة، ويعمل `{{first_name}}` و`{{cart_url}}` كاسمين آخرين لـ `{{customer_name}}` و`{{checkout_url}}`.

## الاستجابة

إرسال ناجح:

```json
{
  "success": true,
  "event": "order_placed",
  "phone": "966500000000",
  "wa_message_id": "wamid.HBgMOTY2NTAwMDAwMDAwFQIAERgSQzE2..."
}
```

رقمك غير متصل أو رفض واتساب مؤقتًا (`202`): تنتظر الرسالة حتى 24 ساعة، فلا ترسلها مرة أخرى:

```json
{ "success": true, "event": "order_placed", "phone": "966500000000", "waiting": true, "reason": "no_instance" }
```

طلب مقبول دون إرسال (`200`):

```json
{ "success": true, "skipped": "no phone number in payload" }
```

```json
{ "success": true, "skipped": "event \"order_updated\" not recognized" }
```

```json
{ "success": true, "skipped": "event \"order_paid\" is turned off" }
```

## الأخطاء

| الحالة | `error` |
|---|---|
| `400` | `event field required. Add a key "event" with value e.g. "order_placed"` |
| `401` | `Invalid or missing API key` |
| `403` | `Failed to send` مع `code` (`plan_limit` أو `opted_out` أو `blocked`)؛ وأيضًا `plan_no_api` / `permission_denied` |
| `429` | `Too many requests` (الرمز `rate_limited`) |
| `404` | `No connected WhatsApp instance found` (للأحداث التي لا تنتظر فقط: `abandoned_cart` و`back_in_stock`) |
| `405` | `Method not allowed` |
| `422` | `Recipient is outside the 24-hour WhatsApp window` (رقم رسمي دون قالب معتمد) |
| `502` | `Failed to send` |

## أمثلة

```bash
curl -X POST https://waabek.com/api/webhooks/wix \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "event": "order_placed",
    "customer_phone": "966500000000",
    "customer_name": "Sara Ahmed",
    "order_id": "1042",
    "total": "250 SAR"
  }'
```

```javascript
await fetch("https://waabek.com/api/webhooks/wix", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.WABEK_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    event: "order_placed",
    customer_phone: "966500000000",
    customer_name: "Sara Ahmed",
    order_id: "1042",
    total: "250 SAR",
  }),
});
```

```php
<?php
$ch = curl_init('https://waabek.com/api/webhooks/wix');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'X-API-Key: ' . getenv('WABEK_API_KEY'),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS     => json_encode([
        'event'          => 'order_placed',
        'customer_phone' => '966500000000',
        'customer_name'  => 'Sara Ahmed',
        'order_id'       => '1042',
        'total'          => '250 SAR',
    ]),
]);
echo curl_exec($ch);
curl_close($ch);
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/webhooks/wix",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={
        "event": "order_placed",
        "customer_phone": "966500000000",
        "customer_name": "Sara Ahmed",
        "order_id": "1042",
        "total": "250 SAR",
    },
    timeout=30,
)
print(resp.json())
```
