---
title: "الطلبات وتأكيد الدفع عند الاستلام"
description: "POST /api/v1/orders — أرسل طلبًا إلى WABEK؛ تتلقى طلبات الدفع عند الاستلام تأكيدًا عبر واتساب بخياري التأكيد والإلغاء."
section: api
order: 14
slug: api/orders
---

# الطلبات وتأكيد الدفع عند الاستلام

```
POST /api/v1/orders
GET  /api/v1/orders
GET  /api/v1/orders/{id}
POST /api/v1/orders/{id}
```

أرسل طلبات متجرك إلى WABEK. عندما يكون الدفع عند الاستلام (`payment_method: "cod"`) وروبوت التأكيد مفعّلًا (**إدارة العملاء ← تأكيد طلبات الدفع عند الاستلام ← الإعدادات**)، يتلقى العميل رسالة واتساب بخيارات **تأكيد** و**إلغاء** و**موعد آخر**. يُحدّث الرد والتذكيرات وانتهاء المهلة حالة الطلب، ويمكنك قراءة `status` عبر `GET`.

لا تُرسل رسالة للطلبات المدفوعة بالتحويل (`payment_method: "transfer"`)، بل تُطابق مع إيصالات الدفع التي يرسلها العميل عبر واتساب.

يتطلب باقة تتيح الوصول إلى API وتشمل ميزة تأكيد الدفع عند الاستلام (حسب باقتك). تحتاج المفاتيح ذات الصلاحيات المقيّدة إلى `send` لإنشاء الطلبات أو تغييرها، وإلى `contacts:read` لقراءتها.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` |

## إنشاء طلب

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `phone` | string | نعم | رقم واتساب العميل بالصيغة الدولية. تُقبل الأرقام المحلية فقط عند ضبط رمز دولة افتراضي في إعدادات الروبوت. |
| `total` | number | نعم | المبلغ المطلوب تحصيله. |
| `external_id` | string | لا | معرّف الطلب لديك. إرسال `external_id` نفسه مجددًا يعيد الطلب الموجود (دون رسالة ثانية). |
| `order_number` | string | لا | الرقم الذي يظهر للعميل (افتراضيًا `external_id`). |
| `customer_name` | string | لا | يُستخدم في الرسالة. |
| `currency` | string | لا | رمز ISO، مثل `EGP`. |
| `items` | array | لا | `[{ "name": "...", "quantity": 1, "price": 100 }]`، حتى 50 منتجًا. |
| `shipping_address` | string | لا | |
| `payment_method` | string | لا | `cod` (افتراضي) أو `transfer` أو `other`. |
| `language` | string | لا | `ar` أو `en` أو `fr` أو `tr`. افتراضيًا إعداد الروبوت. |
| `instance_id` | string | لا | الرقم المُرسِل. افتراضيًا إعداد الروبوت ثم رقمك الافتراضي. |
| `send_confirmation` | boolean | لا | `false` يحفظ الطلب دون مراسلة العميل. |
| `source` | string | لا | `api` (افتراضي) أو `woocommerce` أو `wix`. مع `woocommerce` تكتب WABEK النتيجة في المتجر عند حفظ مفاتيح WooCommerce في الإعدادات. |

### آلية العمل

- تُحفظ الطلبات القادمة من أرقام في قائمة الحظر، والطلبات مرتفعة المخاطرة عند تفعيل «إيقاف الطلبات مرتفعة المخاطرة»، بالحالة `status: "flagged"` ولا تُرسل إليها رسالة.
- عبر WhatsApp Cloud API لا يمكن مراسلة عميل لم يراسلك خلال آخر 24 ساعة إلا بقالب معتمد. اضبط القالب في إعدادات الروبوت، وإلا يحصل الطلب على `status: "failed"` مع `status_reason` يوضح السبب.
- عبر واتساب ويب تعرض الرسالة خيارات مرقّمة (1 للتأكيد، 2 للإلغاء، 3 لموعد آخر).
- لا يحسم الطلب إلا رد واضح. إذا كان الرد سؤالًا أو رسالة صوتية أو أي شيء آخر ليس تأكيدًا ولا إلغاءً، يسأل التذكير مرة أخرى، ثم يوقَف الطلب لفريقك (`status: "flagged"` و`status_reason: "unclear_reply"`).
- يوقَف لفريقك أيضًا الطلب الذي طلب عميله موعدًا آخر ولم يحدده (`status_reason: "no_date"`)، ولا يتحول أبدًا إلى `no_answer`.

### الاستجابة `201`

```json
{
  "order": {
    "id": "3f1c2b9a-1d2e-4f5a-8b9c-0123456789ab",
    "source": "api",
    "external_id": "1042",
    "order_number": "1042",
    "customer_name": "Ahmed Ali",
    "phone": "201001234567",
    "currency": "EGP",
    "total": 1250,
    "payment_method": "cod",
    "payment_status": "unpaid",
    "status": "awaiting_reply",
    "risk_score": 0,
    "risk_reasons": [],
    "sent_at": "2026-12-10T09:30:00.000Z",
    "created_at": "2026-12-10T09:30:00.000Z"
  },
  "created": true
}
```

تُعاد `200` مع `"created": false` عندما يكون `external_id` موجودًا مسبقًا.

### حالة الطلب

| `status` | المعنى |
|---|---|
| `pending` | جارٍ الإرسال |
| `awaiting_reply` | أُرسلت الرسالة وبانتظار العميل |
| `reschedule_requested` | طلب العميل موعدًا آخر ويختاره الآن |
| `confirmed` | أكّده العميل أو فريقك، أو دُفع قبل وصول الرد (`status_reason: "paid"`) |
| `rescheduled` | مؤكَّد بموعد توصيل جديد (`rescheduled_to`) |
| `cancelled` | ألغاه العميل أو فريقك أو المتجر (`status_reason: "store_cancelled"`) |
| `no_answer` | لم يصل رد خلال المهلة المحددة في إعدادات الروبوت |
| `flagged` | موقوف للمراجعة: قائمة الحظر أو مخاطرة مرتفعة أو رد يحتاج إلى قرار فريقك (`status_reason`) |
| `failed` | تعذّر الإرسال (`status_reason`) |
| `not_required` | محفوظ دون تأكيد (ليس دفعًا عند الاستلام، أو الروبوت متوقف)، أو شُحن قبل أن يرد العميل |

## عرض الطلبات وقراءتها

`GET /api/v1/orders?status=confirmed&phone=201001234567&limit=50&offset=0` يعيد `{ "orders": [...], "total": 12 }`.

`GET /api/v1/orders/{id}` يعيد طلبًا واحدًا. للبحث بمعرّفك أنت: `GET /api/v1/orders/1042?by=external_id&source=api`.

## الإلغاء أو التعيين كمدفوع أو مكتمل

أرسل `POST /api/v1/orders/{id}` لإبلاغ WABEK بما حدث للطلب في متجرك. ينتهي بذلك سؤال العميل: لا تذكير ولا انتهاء مهلة. لا يُكتب هذا التغيير في المتجر، وتكرار الإجراء نفسه لا يغيّر شيئًا.

| المحتوى | متى تستخدمه | النتيجة |
|---|---|---|
| `{ "action": "cancel" }` | أُلغي الطلب | `cancelled` |
| `{ "action": "mark_paid" }` | دُفع الطلب | يُعيَّن كمدفوع. ويصبح الطلب الذي لم يصل رد عليه `confirmed`، وإذا كان العميل قد طلب موعدًا آخر فيتفق معه فريقك على الموعد |
| `{ "action": "complete" }` | وصل الطلب إلى العميل ودُفع | يُعيَّن كمدفوع ولا يبقى ما يحتاج إلى قرار |

## الأخطاء

| الحالة | `code` | السبب |
|---|---|---|
| `400` | `invalid_order` | `phone` مفقود أو `total` غير صالح |
| `400` | `invalid_phone` | الرقم ليس بالصيغة الدولية |
| `401` | | مفتاح API غير صالح |
| `403` | `plan_no_api` | باقتك لا تتيح الوصول إلى API |
| `403` | `permission_denied` | المفتاح لا يملك `send` / `contacts:read` |
| `404` | | الطلب غير موجود |
| `429` | `rate_limited` | أكثر من 100 طلب في الدقيقة |

## أمثلة

```bash
curl -X POST https://waabek.com/api/v1/orders \
  -H "X-API-Key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"external_id":"1042","phone":"+201001234567","customer_name":"Ahmed Ali","total":1250,"currency":"EGP","payment_method":"cod"}'
```

```javascript
const res = await fetch('https://waabek.com/api/v1/orders', {
  method: 'POST',
  headers: { 'X-API-Key': 'YOUR_API_KEY', 'Content-Type': 'application/json' },
  body: JSON.stringify({ external_id: '1042', phone: '+201001234567', customer_name: 'Ahmed Ali', total: 1250, currency: 'EGP', payment_method: 'cod' }),
})
const { order } = await res.json()
console.log(order.status)
```

```php
$ch = curl_init('https://waabek.com/api/v1/orders');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['X-API-Key: YOUR_API_KEY', 'Content-Type: application/json'],
  CURLOPT_POSTFIELDS => json_encode(['external_id' => '1042', 'phone' => '+201001234567', 'total' => 1250, 'currency' => 'EGP', 'payment_method' => 'cod']),
]);
$order = json_decode(curl_exec($ch), true)['order'];
```

```python
import requests

r = requests.post(
    "https://waabek.com/api/v1/orders",
    headers={"X-API-Key": "YOUR_API_KEY"},
    json={"external_id": "1042", "phone": "+201001234567", "total": 1250, "currency": "EGP", "payment_method": "cod"},
)
print(r.json()["order"]["status"])
```
