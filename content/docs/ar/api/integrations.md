---
title: "واجهة برمجة موصّلات CRM"
description: "GET /api/v1/integrations/orders وGET وPOST /api/v1/integrations/shipments وPOST /api/v1/integrations/deals-won — الطلبات وتتبّع الشحنات والصفقات الرابحة من موصّلات CRM."
section: api
order: 15
slug: api/integrations
---

# واجهة برمجة موصّلات CRM

تتيح هذه النقاط لأنظمتك الوصول إلى بيانات [موصّلات CRM](/docs/integrations/connectors). تستخدم المصادقة نفسها المستخدمة في بقية الواجهة: أرسل مفتاحك في `X-API-Key` (أو `Authorization: Bearer <key>`). راجع [المصادقة](/docs/api/authentication). الحد 100 طلب في الدقيقة لكل مفتاح.

| النقطة | صلاحية المفتاح |
|---|---|
| `GET /api/v1/integrations/orders` | `contacts:read` |
| `GET /api/v1/integrations/shipments` | `contacts:read` |
| `POST /api/v1/integrations/shipments` | `send` |
| `POST /api/v1/integrations/deals-won` | `contacts:write` |

## عرض الطلبات

```
GET /api/v1/integrations/orders
```

الطلبات المتزامنة من متاجرك المربوطة (سلة وزد وShopify وTrendyol وikas) ومن Foodics، الأحدث تحديثاً أولاً.

| المعامل | النوع | الوصف |
|---|---|---|
| `stage` | string | `pending` أو `confirmed` أو `processing` أو `shipped` أو `delivered` أو `cancelled` أو `refunded` أو `unknown` |
| `connection_id` | string | طلبات اتصال واحد فقط |
| `phone` | string | هاتف العميل، أرقام مع رمز الدولة |
| `updated_since` | string (ISO 8601) | الطلبات المتزامنة في هذا الوقت أو بعده فقط |
| `page` | integer | رقم الصفحة، الافتراضي `1` |
| `limit` | integer | من `1` إلى `100`، الافتراضي `50` |

`200 OK`

```json
{
  "orders": [
    {
      "id": "7a1c2e3f-4b5d-4c6e-8f90-a1b2c3d4e5f6",
      "provider": "salla",
      "connection_id": "1f2e3d4c-5b6a-4987-8a7b-6c5d4e3f2a1b",
      "external_id": "1874502233",
      "stage": "shipped",
      "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
      "synced_at": "2026-12-01T10:15:00.000Z",
      "number": "218734",
      "isCod": true,
      "paid": false,
      "total": { "amount": 250, "currency": "SAR" },
      "customer": { "externalId": "99812", "name": "Sara Ali", "phone": "966500000000", "email": "sara@example.com" },
      "items": [{ "name": "Abaya", "quantity": 1, "unitPrice": 250 }],
      "trackingNumber": "3215478890",
      "trackingUrl": "https://www.aramex.com/track/results?ShipmentNumber=3215478890"
    }
  ],
  "pagination": { "page": 1, "limit": 50, "total": 1, "has_more": false }
}
```

كائن الطلب هو الشكل الموحّد الذي يستخدمه WABEK لكل المتاجر، وتُحذف الحقول التي لا يوفرها المتجر.

## عرض الشحنات

```
GET /api/v1/integrations/shipments
```

| المعامل | النوع | الوصف |
|---|---|---|
| `tracking_number` | string | هذه البوليصة فقط |
| `page` | integer | رقم الصفحة، الافتراضي `1` |
| `limit` | integer | من `1` إلى `100`، الافتراضي `50` |

تحتوي كل شحنة على `tracking_number` و`tracking_url` و`stage` (`created` أو `picked_up` أو `in_transit` أو `out_for_delivery` أو `delivered` أو `failed_attempt` أو `returned` أو `cancelled` أو `unknown`) و`status_text` (نص شركة الشحن) و`recipient_phone` و`recipient_name` و`order_reference` و`notify_whatsapp` و`last_checked_at` و`delivered_at` والطوابع الزمنية.

## تتبّع شحنة

```
POST /api/v1/integrations/shipments
```

يتتبّع بوليصة شحن أُنشئت خارج WABEK ويرسل تحديثات التتبع على واتساب إلى المستلم. يجب أن تكون شركة الشحن مربوطة في WABEK.

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `carrier` | string | نعم | `aramex` أو `smsa` أو `bosta` أو `yurtici` أو `mng` |
| `tracking_number` | string | نعم | رقم البوليصة |
| `recipient_phone` | string | لا | رقم واتساب مع رمز الدولة. لا تُرسل رسائل دونه |
| `recipient_name` | string | لا | يُستخدم في الرسالة |
| `order_reference` | string | لا | رقم طلبك، يظهر في الرسالة |
| `notify` | boolean | لا | `false` للتتبّع دون إرسال رسائل. الافتراضي `true` |

يعيد `201 Created` القيمة `{ "shipment": { "id", "tracking_number", "tracking_url", "stage", "created_at" } }`. إرسال شركة الشحن والبوليصة نفسيهما مرة أخرى يحدّث الشحنة الموجودة.

## الإبلاغ عن صفقة رابحة

```
POST /api/v1/integrations/deals-won
```

ينشئ أمر بيع أو فاتورة في كل نظام CRM أو محاسبة مربوط فُعّل فيه خيار **عند ربح صفقة**. يُعالج معرّف الصفقة `id` مرة واحدة فقط لكل اتصال.

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `id` | string | نعم | معرّف الصفقة لديك |
| `title` | string | نعم | عنوان الصفقة، ويُستخدم وصفاً للبند |
| `amount` | number | لا | قيمة الصفقة |
| `currency` | string | لا | رمز ISO 4217، الافتراضي `SAR` |
| `contact` | object | لا | `{ "name", "phone", "email" }` للعميل |

يعيد `200 OK` القيمة `{ "results": [ { "connectionId", "provider", "externalId" } ] }`، ويحتوي العنصر على `error` بدلاً من `externalId` إذا رفض ذلك النظام الطلب.

## الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| `400` | `missing_fields`، `invalid_carrier`، `carrier_not_connected` | الطلب ناقص، أو شركة الشحن غير معروفة أو غير مربوطة |
| `401` | `unauthorized` | مفتاح API مفقود أو غير صالح |
| `403` | `permission_denied` | لا يملك المفتاح الصلاحية المذكورة في الجدول أعلاه |
| `403` | `plan_limit` | لا تتضمن باقتك فئة الموصّل هذه |
| `429` | `rate_limited` | تجاوز 100 طلب في الدقيقة |

## أمثلة

```bash
curl "https://waabek.com/api/v1/integrations/orders?stage=pending&limit=20" \
  -H "X-API-Key: $WABEK_API_KEY"

curl -X POST "https://waabek.com/api/v1/integrations/shipments" \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"carrier":"aramex","tracking_number":"3215478890","recipient_phone":"966500000000","recipient_name":"Sara","order_reference":"1042"}'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/integrations/deals-won", {
  method: "POST",
  headers: { "X-API-Key": process.env.WABEK_API_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({
    id: "deal-5531",
    title: "Annual support contract",
    amount: 12000,
    currency: "SAR",
    contact: { name: "Omar", phone: "966511111111", email: "omar@example.com" },
  }),
});
console.log(await res.json());
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/integrations/shipments');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_POST           => true,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY'), 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS     => json_encode([
        'carrier'         => 'bosta',
        'tracking_number' => '7234561',
        'recipient_phone' => '201000000000',
    ]),
]);
echo curl_exec($ch);
curl_close($ch);
```

```python
import os
import requests

resp = requests.get(
    "https://waabek.com/api/v1/integrations/orders",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    params={"updated_since": "2026-12-01T00:00:00Z", "limit": 100},
    timeout=30,
)
for order in resp.json()["orders"]:
    print(order["provider"], order.get("number"), order["stage"])
```
