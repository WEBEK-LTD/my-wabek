---
title: "واجهة التجارة البرمجية"
description: "المنتجات والطلبات وروابط الدفع ومطابقة المدفوعات — /api/v1/commerce."
seo_description: "مرجع واجهة التجارة: أرسل كتالوج منتجاتك، وأنشئ الطلبات وانقلها بين حالاتها، واطلب روابط الدفع، وطابِق التحويلات اليدوية من أنظمتك مباشرة."
section: api
order: 14
slug: api/commerce
---

# واجهة التجارة البرمجية

اقرأ متجرك على واتساب واكتب فيه من أنظمة أخرى: أرسل الكتالوج، وأنشئ الطلبات، وانقلها بين حالاتها (يتلقى العميل رسالة واتساب لكل حالة)، واطلب روابط الدفع، وطابِق التحويلات اليدوية.

تتطلب باقة تتضمن التجارة والوصول إلى API (راجع [الباقات والحدود](/docs/getting-started/plans-limits)).

## المصادقة

كبقية الواجهة — راجع [المصادقة](/docs/api/authentication):

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` |

تحتاج نقاط القراءة صلاحية المفتاح `contacts:read`، ونقاط الكتابة `contacts:write` (لأن الطلبات تحمل بيانات العملاء). حد الطلبات: 100 طلب في الدقيقة لكل مفتاح.

## المنتجات

### عرض المنتجات

```
GET /api/v1/commerce/products?q=&sku=&source=&page=1&limit=50
```

| المعامل | الوصف |
|---|---|
| `q` | بحث في الاسم والرمز (SKU) |
| `sku` | رمز مطابق تمامًا |
| `source` | مصدر المنتج: `manual` أو `woocommerce` أو `wix` أو `api` أو اسم الموصل الخاص بك |
| `page`، `limit` | الترقيم (`limit` حتى 100) |

### إنشاء المنتجات أو تحديثها

```
POST /api/v1/commerce/products
```

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `source` | string | لا | اسم نظامك (أحرف إنجليزية صغيرة وأرقام و`-` أو `_`). الافتراضي `api`. يُعرَّف المنتج بـ `source` و`external_id` معًا. |
| `products` | object[] | نعم | حتى 500 منتج |
| `products[].external_id` | string | نعم | معرّف المنتج لديك |
| `products[].name` | string | نعم (للجديد) | الاسم |
| `products[].price` | number | نعم (للجديد) | السعر |
| `products[].currency` | string | لا | رمز ISO ‏(`EGP`، `SAR`، `AED`، `TRY`، `USD` …). الافتراضي: عملتك الأساسية |
| `products[].sku` | string | لا | يكتبه العملاء لطلب التنبيه (`NOTIFY <sku>`) |
| `products[].description`، `category`، `image_url`، `product_url` | string | لا | تظهر في بطاقة المنتج المرسلة في المحادثات |
| `products[].compare_at_price` | number | لا | السعر القديم (يظهر مشطوبًا) |
| `products[].vat_rate` | number | لا | نسبة الضريبة لهذا المنتج؛ فارغ = نسبة متجرك |
| `products[].track_inventory` | boolean | لا | تتبّع المخزون |
| `products[].stock_qty` | integer | لا | الكمية المتوفرة |
| `products[].is_active` | boolean | لا | `false` يخفي المنتج |
| `products[].meta_retailer_id` | string | لا | معرّف المحتوى في كتالوج Meta (رسائل منتجات واتساب الأصلية) |

إرسال منتج موجود مرة أخرى يحدّثه. عندما يعود منتج إلى المخزون أو ينخفض سعره، يُنبَّه العملاء الذين طلبوا ذلك عبر واتساب.

الاستجابة `200 OK`:

```json
{ "created": 2, "updated": 31, "skipped": [] }
```

تُتخطّى المنتجات الجديدة التي تتجاوز حد المنتجات في باقتك وتظهر في `skipped`.

## الطلبات

### عرض الطلبات

```
GET /api/v1/commerce/orders?status=&phone=&from=2026-12-01&to=2026-12-31&page=1&limit=50
```

`status`: ‏`new`، `confirmed`، `paid`، `shipped`، `delivered`، `cancelled`، `returned`. و`from` و`to` يومان (`YYYY-MM-DD`) بالمنطقة الزمنية لحسابك.

### إنشاء طلب

```
POST /api/v1/commerce/orders
```

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `customer_phone` | string | نعم | رقم واتساب مع رمز الدولة، أرقام فقط |
| `customer_name` | string | لا | الاسم |
| `items` | object[] | نعم | ‏`{ product_id \| sku \| external_id, quantity }` لمنتجات الكتالوج، أو `{ name, unit_price, quantity }` لبند مخصص |
| `currency` | string | لا | الافتراضي: عملة أول منتج |
| `discount_pct` | number | لا | الخصم على البضاعة بالنسبة المئوية |
| `address` | object | لا | ‏`{ text, city, lat, lng }`. تُحسب رسوم التوصيل من منطقة التوصيل المطابقة |
| `delivery_fee` | number | لا | حدّد الرسوم بنفسك بدل رسوم المنطقة |
| `notes` | string | لا | ملاحظات داخلية |
| `send_summary` | boolean | لا | `true` يرسل ملخص الطلب إلى العميل عبر واتساب |
| `ask_location` | boolean | لا | `true` ينتظر مشاركة العميل لموقعه (تُضاف الرسوم حينها) |

يطبّق WABEK أسعار الكتالوج وقائمة أسعار العميل والضريبة وسعر صرف اليوم. تُحجز كمية المنتجات المتتبَّعة؛ والطلب الذي يتجاوز المخزون يُرد عليه بـ `409` والرمز `out_of_stock`.

الاستجابة هي `{ "order": …, "warnings": [] }`. قد تحتوي `warnings` على `outside_delivery_zones` أو `below_minimum_order` أو `fx_rate_missing` (لا يوجد سعر صرف لهذه العملة، فيظهر الطلب منفصلًا في التقارير) أو `approval_pending`: الخصم أعلى من الحد الذي يسمح به متجرك دون مدير. تكون قيمة `approval_status` لهذا الطلب `pending`؛ فلا يمكن تأكيده أو دفعه، ولا يُرسل شيء إلى العميل، حتى يعتمد مدير الخصم من صفحة الطلب.

### طلبات المتاجر (الموصلات)

أرسل `source` و`external_id` لنسخ طلب من متجرك. الاستدعاء متكرر بأمان (idempotent): أول استدعاء ينشئ الطلب (دون حجز مخزون)، والاستدعاءات التالية بنفس `external_id` تنقل `status` و`payment_status` فقط. لا يُحسب ضمن حد الطلبات الشهري في باقتك إلا الطلبات الجديدة.

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `source` | string | نعم | اسم متجرك (أحرف إنجليزية صغيرة وأرقام و`-` أو `_`) |
| `external_id` | string | نعم | معرّف الطلب في متجرك |
| `customer_phone` | string | نعم (للجديد) | رقم واتساب مع رمز الدولة، أرقام فقط |
| `items` | object[] | نعم (للجديد) | ‏`{ external_product_id, name, sku, unit_price, quantity }` |
| `discount_total` | number | لا | الخصم على البضاعة كمبلغ |
| `delivery_fee` | number | لا | رسوم التوصيل |
| `status` | string | لا | حالة الطلب في متجرك. يمكن أن تتقدّم مباشرةً، مثل الانتقال من `new` إلى `shipped` أو `delivered` عند الدفع عند الاستلام؛ ولا تعود إلى الوراء أبدًا |
| `payment_status` | string | لا | ‏`unpaid` أو `paid` أو `refunded` |
| `notify` | boolean | لا | `true` يرسل إلى العميل رسالة واتساب للحالة الجديدة. الافتراضي `false`: لا تصل العميل أي رسالة، فيمكنك نسخ طلباتك السابقة أيضًا |

تعمل الحقول `customer_name` و`currency` و`address` و`notes` كما في قسم «إنشاء طلب». الطلب المدفوع أصلًا عند إرساله أول مرة لا يكسب نقاط ولاء ولا يُطلب له تقييم، إلا إذا كانت `notify` تساوي `true`؛ أما الذي يُدفع لاحقًا فيكسب نقاطه.

```json
{
  "source": "salla",
  "external_id": "SA-99812",
  "customer_phone": "966551234567",
  "customer_name": "Omar",
  "currency": "SAR",
  "status": "paid",
  "payment_status": "paid",
  "items": [{ "external_product_id": "771", "name": "Coffee beans 1kg", "unit_price": 95, "quantity": 2 }],
  "delivery_fee": 20
}
```

الاستجابة هي `{ "order": …, "created": true, "warnings": [] }` بالحالة `201` لطلب جديد، أو `200` مع `"created": false` لطلب موجود من قبل. تحمل `order.status` دائمًا حالة الطلب الآن. إذا تعذّر ضبط الحالة التي أرسلتها، لأن الطلب في مرحلة أبعد أو أُلغي، تحتوي `warnings` على `status_not_moved`؛ والقيمة التي لا يعرفها WABEK تعطي `unknown_status` أو `unknown_payment_status`.

### عرض طلب

```
GET /api/v1/commerce/orders/{id}
```

### تغيير الحالة

```
PATCH /api/v1/commerce/orders/{id}
```

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `status` | string | نعم | الحالة التالية. الانتقالات المسموحة: new ← confirmed / paid / cancelled؛ confirmed ← paid / shipped / cancelled؛ paid ← shipped / delivered / cancelled / returned؛ shipped ← delivered / returned / cancelled؛ delivered ← returned |
| `tracking` | string | لا | يُضاف إلى رسالة «تم الشحن» |
| `notify` | boolean | لا | الافتراضي `true`: تصل العميل رسالة الحالة الجديدة. `false` يغيّرها دون رسالة |

الانتقال غير المسموح يُرد عليه بـ `409` والرمز `invalid_transition`. الطلب الذي ينتظر خصمه اعتماد مدير (`approval_pending`) أو رُفض خصمه (`approval_rejected`) لا يمكن إلا إلغاؤه حتى يُتخذ القرار من صفحة الطلب.

### كائن الطلب

```json
{
  "order": {
    "id": "6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f",
    "number": 1048,
    "status": "new",
    "payment_status": "pending",
    "approval_status": "not_required",
    "payment_method": "instapay",
    "payment_reference": "WB1048K7",
    "customer": { "phone": "201001234567", "name": "Mariam", "contact_id": null },
    "currency": "EGP",
    "exchange_rate": 1,
    "base_currency": "EGP",
    "subtotal": 1260,
    "discount_pct": 5,
    "discount_total": 63,
    "vat_rate": 14,
    "prices_include_vat": true,
    "vat_total": 155.21,
    "delivery_fee": 98,
    "total": 1295,
    "amount_paid": 0,
    "address": { "text": "Building 12, Street 9, Maadi", "city": "Cairo", "lat": 29.9602, "lng": 31.2569 },
    "notes": null,
    "source": "api",
    "external_source": null,
    "external_id": null,
    "created_at": "2026-12-10T11:50:00.000Z",
    "updated_at": "2026-12-10T11:52:00.000Z",
    "items": [{ "product_id": "1b9d…", "name": "Ethiopian Yirgacheffe 250g", "sku": "COF-ETH-250", "unit_price": 420, "quantity": 2, "line_total": 840 }]
  }
}
```

`exchange_rate` هو عدد وحدات `currency` مقابل 1 من `base_currency` في يوم إنشاء الطلب (`0` = لم يُحدَّد سعر). وقيمة `approval_status` هي `not_required` أو `pending` أو `approved` أو `rejected`.

## روابط الدفع

```
POST /api/v1/commerce/orders/{id}/payment-link
```

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `provider` | string | نعم | ‏`stripe` أو `paymob` أو `iyzico` أو `fawry` أو `moyasar` أو `tabby` أو `tamara` أو `manual` |
| `method` | string | لا | مثل `mada` و`stc_pay` (ميسّر)؛ ومع `manual`: ‏`instapay` أو `vodafone_cash` أو `bank` أو `cash_on_delivery` |
| `amount` | number | لا | الافتراضي: المبلغ المتبقي |
| `send` | boolean | لا | `true` يرسل الرابط (أو رمز فوري / تعليمات التحويل) عبر واتساب |

يستخدم مفاتيح مزوّد الدفع المحفوظة في **إعدادات المتجر ← الدفع**. الاستجابة:

```json
{ "payment_id": "0c9e…", "url": "https://checkout.stripe.com/c/pay/cs_live_…", "reference_code": null, "sent": false }
```

عندما يؤكد المزوّد الدفع (Webhook) يُعلَّم الطلب مدفوعًا ويتلقى العميل رسالة «استلام الدفعة».

## مطابقة المدفوعات

لتحويلات إنستاباي وفودافون كاش والتحويلات البنكية: ابحث عن الطلبات التي قد يسددها التحويل.

```
POST /api/v1/commerce/payment-match
```

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `amount` | number | لا | المبلغ في الإيصال |
| `currency` | string | لا | العملة |
| `reference` | string | لا | مرجع دفع الطلب (مثل `WB1048K7`) |
| `phone` | string | لا | هاتف المرسِل |
| `text` | string | لا | نص الإيصال (تُستخرج المراجع الموجودة فيه) |

```json
{ "matches": [{ "order_id": "6f1c…", "number": 1048, "score": 165, "reasons": ["reference", "amount_due", "phone"], "total": 1295, "amount_paid": 0, "currency": "EGP" }] }
```

تُفحص الطلبات غير المدفوعة أو المدفوعة جزئيًا خلال آخر 60 يومًا فقط، والأفضل مطابقةً أولًا.

## الأخطاء

| الحالة | `code` | السبب |
|---|---|---|
| `400` | ‏`invalid`، `no_items`، `invalid_phone`، `fx_rate_missing`، `nothing_due` … | طلب غير صالح (يوضّح `error` السبب) |
| `401` | — | مفتاح API غير صالح |
| `403` | `plan_feature` | باقتك لا تتضمن التجارة |
| `403` | `plan_limit` | بلغت حد المنتجات أو الطلبات الشهرية في باقتك |
| `403` | `permission_denied` | المفتاح لا يملك `contacts:read` / `contacts:write` |
| `404` | `not_found` | الطلب غير موجود |
| `409` | ‏`out_of_stock`، `invalid_transition`، `approval_pending`، `approval_rejected` | لا يمكن تغيير الطلب بهذه الطريقة |
| `429` | `rate_limited` | طلبات كثيرة جدًا |
| `502` | `provider_error` | رفض مزوّد الدفع الطلب |

## أمثلة

```bash
curl -X POST https://waabek.com/api/v1/commerce/orders \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"customer_phone":"201001234567","customer_name":"Mariam","items":[{"sku":"COF-ETH-250","quantity":2}],"send_summary":true}'
```

```javascript
const r = await fetch('https://waabek.com/api/v1/commerce/orders/' + orderId, {
  method: 'PATCH',
  headers: { 'X-API-Key': process.env.WABEK_API_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ status: 'shipped', tracking: 'ARX-55120' }),
})
const { order } = await r.json()
```

```php
$ch = curl_init('https://waabek.com/api/v1/commerce/products');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['X-API-Key: ' . getenv('WABEK_API_KEY'), 'Content-Type: application/json'],
  CURLOPT_POSTFIELDS => json_encode(['source' => 'erp', 'products' => [['external_id' => 'A1', 'name' => 'Mug', 'price' => 45, 'currency' => 'SAR', 'track_inventory' => true, 'stock_qty' => 12]]]),
]);
$result = json_decode(curl_exec($ch), true);
```

```python
import os, requests
r = requests.post(
    "https://waabek.com/api/v1/commerce/orders/" + order_id + "/payment-link",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={"provider": "moyasar", "method": "mada", "send": True},
)
print(r.json()["url"])
```
