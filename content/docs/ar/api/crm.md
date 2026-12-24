---
title: "نمو المبيعات: المشتريات والسلال والولاء والإحالات والتقييمات"
description: "نقاط نهاية REST لأدوات نمو المبيعات — الطلبات والسلال المتروكة ونقاط الولاء والقسائم والإحالات وطلبات التقييم وعروض الأسعار."
seo_title: "واجهة نمو المبيعات في CRM"
section: api
order: 14
slug: api/crm
---

# نمو المبيعات: المشتريات والسلال والولاء والإحالات والتقييمات

تربط هذه النقاط متجرك أو تطبيقك بأدوات نمو المبيعات في لوحة التحكم (قائمة «إدارة العملاء»). تستخدم المصادقة نفسها المستخدمة في بقية واجهة API ([المصادقة](/docs/api/authentication)) والحد نفسه البالغ 100 طلب في الدقيقة لكل مفتاح ([حدود الطلبات](/docs/api/rate-limits)).

| النقطة | صلاحية المفتاح | الميزة في الباقة |
|---|---|---|
| `POST /api/v1/growth/purchases` | `contacts:write` | الولاء أو الإحالات أو تقييمات Google أو استرجاع السلال |
| `POST /api/v1/growth/carts` | `contacts:write` | استرجاع السلال |
| `GET /api/v1/growth/loyalty` | `contacts:read` | الولاء والقسائم |
| `POST /api/v1/growth/loyalty` | `contacts:write` | الولاء والقسائم |
| `POST /api/v1/growth/coupons/validate` | `contacts:read` | الولاء والقسائم |
| `GET /api/v1/growth/referrals` | `contacts:read` | برنامج الإحالة |
| `POST /api/v1/growth/referrals` | `contacts:write` | برنامج الإحالة |
| `POST /api/v1/growth/reviews` | `send` | طلبات تقييم Google |
| `GET /api/v1/growth/quotes` | `contacts:read` | عروض الأسعار |

إذا لم تتضمن باقتك الميزة يكون الرد `403` مع `"code": "plan_feature"`. تُكتب أرقام الهواتف أرقامًا فقط مع رمز الدولة (مثل `966500000000`).

> **ملاحظة:** تستدعي إضافة WABEK WhatsApp لـ WooCommerce (الإصدار 1.2.0 أو أحدث) النقطتين `/api/v1/growth/carts` و`/api/v1/growth/purchases` نيابةً عنك عند تفعيل «دع WABEK يرسل التذكيرات» و«إرسال الطلبات المدفوعة إلى إدارة العملاء في WABEK». أما متاجر Wix فتُربط تلقائيًا عبر تطبيق WABEK.

## تسجيل عملية شراء

```
POST /api/v1/growth/purchases
```

استدعِها عند دفع الطلب. بحسب باقتك وإعدادات إدارة العملاء، يسجّل WABEK استخدام القسيمة، ويضيف نقاط الولاء (ويرسل للعميل رصيده الجديد)، ويكافئ صاحب الإحالة عند أول شراء لصديقه، ويغلق السلال المتروكة للعميل (وإذا أُرسل تذكير تُحتسب سلة واحدة منها إيرادًا مسترجعًا، فتكون قيمة `carts_recovered` إما `0` أو `1`)، ويجدول طلب تقييم على Google. تُنفَّذ كل خطوة مرة واحدة لكل `order_id`، لذا فإعادة المحاولة آمنة.

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `order_id` | string | نعم | رقم الطلب لديك |
| `phone` | string | نعم | هاتف العميل |
| `amount` | number | نعم | إجمالي الطلب |
| `currency` | string | لا | رمز ISO مثل `SAR` |
| `name` | string | لا | اسم العميل |
| `coupon_code` | string | لا | رمز القسيمة المستخدمة في الطلب |
| `cart_id` | string | لا | السلة التي يُكملها هذا الطلب (كما أُرسلت إلى `/api/v1/growth/carts`) |
| `status` | string | لا | `paid` (الافتراضي) أو `placed`: طلب لم يُدفع بعد، يوقف تذكيرات السلة فقط |
| `review_request` | boolean | لا | `false` = عدم طلب تقييم من العميل لهذا الطلب |

```json
{
  "ok": true,
  "points_earned": 360,
  "points_balance": 1240,
  "coupon_discount": 72,
  "coupon_error": null,
  "carts_recovered": 1,
  "review_scheduled": true
}
```

## إرسال سلة متروكة

```
POST /api/v1/growth/carts
```

أرسل السلة عندما يكتب المتسوق رقم هاتفه عند الدفع ولا يُتم الطلب. يرسل WABEK تسلسل التذكيرات المحدد في إدارة العملاء ← استرجاع السلال (حتى ثلاث رسائل) إلى أن يصل طلب بالرقم نفسه أو بقيمة `cart_id` نفسها، أو حتى تنتهي أيام **التوقف بعد**. إرسال `cart_id` نفسه مرة أخرى يحدّث السلة.

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `cart_id` | string | نعم | معرّف السلة لديك |
| `phone` | string | نعم | هاتف المتسوق |
| `name` | string | لا | الاسم الأول |
| `email` | string | لا | البريد الإلكتروني |
| `total` | number | لا | إجمالي السلة |
| `currency` | string | لا | رمز ISO |
| `items` | array | لا | `[{ "name", "qty", "price" }]` |
| `cart_url` | string | لا | رابط يستعيد السلة (يُستخدم في الرسائل) |
| `language` | string | لا | `ar` أو `en` أو `fr` أو `tr` |
| `abandoned_at` | string | لا | تاريخ بصيغة ISO، والافتراضي الآن |
| `source` | string | لا | `woocommerce` أو `api` (الافتراضي) |
| `status` | string | لا | القيمة `cancelled` توقف تذكيرات هذه السلة، مثلًا عندما يسحب المتسوق موافقته. يكفي معها `cart_id` و`source`، ولا يُعد عدم وجود السلة خطأً |

```json
{ "ok": true, "id": "3f6c…", "status": "open", "reminders": true }
```

## نقاط الولاء

```
GET /api/v1/growth/loyalty?phone=966500000000
POST /api/v1/growth/loyalty
```

يعيد `GET` الرصيد والمكافآت التي يمكن للعميل استبدالها. ويضيف `POST` نقاطًا أو يخصمها: `{ "phone", "points", "note" }` (قيمة `points` عدد صحيح غير صفري، وسالب للخصم). خصم نقاط أكثر من الرصيد يعيد `400` مع `"code": "insufficient"`.

```json
{
  "phone": "966500000000",
  "points": 1240,
  "lifetime_points": 3100,
  "orders": 7,
  "rewards": [
    { "id": "…", "name": "10% off", "points_cost": 500, "discount_type": "percent", "discount_value": 10, "available": true }
  ]
}
```

## التحقق من قسيمة

```
POST /api/v1/growth/coupons/validate
```

الجسم: `{ "code", "amount", "phone" }`. يتحقق من الرمز عند الدفع دون استخدامه؛ سجّل الاستخدام بإرسال `coupon_code` مع `POST /api/v1/growth/purchases`.

```json
{ "valid": true, "code": "SUMMER20", "discount": 72, "discount_type": "percent", "discount_value": 20, "expires_at": "2026-12-31T23:59:00.000Z" }
```

عندما لا يمكن استخدام الرمز: `{ "valid": false, "reason": "expired" }`. الأسباب: `not_found` و`inactive` و`not_started` و`expired` و`used_up` و`customer_limit` و`min_order` و`not_yours`.

## الإحالات

```
GET /api/v1/growth/referrals?phone=966500000000&name=Sara
POST /api/v1/growth/referrals
```

يعيد `GET` رمز الإحالة الخاص بالعميل ورابطه (يُنشأ في أول استدعاء) مع عدد الزيارات والانضمامات والمكافآت. ويسجّل `POST` صديقًا سجّل في موقعك باستخدام رمز: `{ "code", "phone", "name" }`. ويعيد `422` مع `reason` عند عدم قبول الإحالة: `disabled` و`unknown_code` و`self_referral` و`existing_customer` و`already_referred` و`invalid_phone`.

## طلب تقييم على Google

```
POST /api/v1/growth/reviews
```

الجسم: `{ "phone", "name", "order_id", "delay_hours" }`. يجدول طلب تقييم (مدة الانتظار والرسالة الافتراضيتان من إدارة العملاء ← تقييمات Google). يُطلب من العميل مرة واحدة على الأكثر خلال فترة الانتظار المحددة، وإلا يكون الرد `422` مع `"reason": "cooldown"`.

## عرض عروض الأسعار

```
GET /api/v1/growth/quotes?status=accepted&phone=966500000000&limit=50&page=1
```

يعيد عروض الأسعار مع حالتها (`draft` و`sent` و`viewed` و`accepted` و`declined` و`expired`) وبنودها ورابط العميل وبيانات التتبع: `sent_at` و`first_viewed_at` و`last_viewed_at` و`views` و`seconds_viewed`. ويعدّ `total` كل العروض المطابقة، و`limit` من 1 إلى 200.

## أمثلة

```bash
curl -X POST https://waabek.com/api/v1/growth/purchases \
  -H "X-API-Key: wbk_your_key" \
  -H "Content-Type: application/json" \
  -d '{"order_id":"10234","phone":"966500000000","name":"Sara Ali","amount":360,"currency":"SAR","coupon_code":"SUMMER20"}'
```

```javascript
await fetch('https://waabek.com/api/v1/growth/carts', {
  method: 'POST',
  headers: { 'X-API-Key': 'wbk_your_key', 'Content-Type': 'application/json' },
  body: JSON.stringify({
    cart_id: 'cart-8812',
    phone: '966500000000',
    name: 'Sara',
    total: 489,
    currency: 'SAR',
    items: [{ name: 'Leather wallet', qty: 1, price: 289 }],
    cart_url: 'https://shop.example.com/cart?restore=8812'
  })
})
```

```php
$ch = curl_init('https://waabek.com/api/v1/growth/coupons/validate');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['X-API-Key: wbk_your_key', 'Content-Type: application/json'],
  CURLOPT_POSTFIELDS => json_encode(['code' => 'SUMMER20', 'amount' => 360, 'phone' => '966500000000']),
]);
$result = json_decode(curl_exec($ch), true);
```

```python
import requests

r = requests.get(
    "https://waabek.com/api/v1/growth/loyalty",
    params={"phone": "966500000000"},
    headers={"X-API-Key": "wbk_your_key"},
)
print(r.json()["points"])
```
