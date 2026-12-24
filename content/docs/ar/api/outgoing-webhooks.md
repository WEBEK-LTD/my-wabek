---
title: "Webhooks الصادرة"
description: "الأحداث التي ترسلها WABEK إلى رابطك، وصيغتها، وترويسة التوقيع وكيفية التحقق منها."
seo_description: "استقبل طلبًا موقّعًا على رابطك عند كل حدث في حسابك: قائمة الأحداث وبياناتها، والتحقق من التوقيع، وإعادة المحاولة، واختبار الرابط."
section: api
order: 13
slug: api/outgoing-webhooks
---

# Webhooks الصادرة

ترسل WABEK طلب `POST` موقّعًا إلى رابط HTTPS تسجّله عند وقوع حدث في حسابك. تُدار الروابط من **Integrations ← Webhooks ← Outgoing Webhooks** في لوحة التحكم، ويشترك كل رابط في حدث واحد.

## الأحداث

| الحدث | متى يُرسل |
|---|---|
| `message_received` | عندما يرسل إليك جهة اتصال رسالة (رقم Cloud API أو واتساب ويب) |
| `message_sent` | عند إرسال أي رسالة صادرة: عبر API أو صندوق الوارد أو الحملات أو روبوت المحادثة أو الأتمتة أو الذكاء الاصطناعي (ما عدا الرسائل التي تحمل رمز تحقق) |
| `message_status` | عندما تصبح رسالة صادرة `delivered` أو `read` أو `failed`. ويشمل رموز التحقق، دون الرمز نفسه |
| `contact_created` | عند إنشاء جهة اتصال جديدة: من لوحة التحكم أو API أو أول رسالة من رقم غير معروف أو استيراد أو نموذج أو حجز أو مزامنة متجر أو CRM أو إضافة Chrome. وتُرسل جهات الاستيراد والمزامنة واحدة تلو الأخرى في الخلفية |
| `campaign_completed` | عند انتهاء حملة من الإرسال |
| `opt_out` | عندما يلغي جهة اتصال اشتراكه (الكلمة `STOP` أو زر لوحة التحكم أو API) |
| `opt_in` | عندما يعيد جهة اتصال اشتراكه (الكلمة `START` أو زر لوحة التحكم أو API) |
| `chatbot_triggered` | عند بدء مسار روبوت محادثة لجهة اتصال |
| `link_clicked` | عند فتح رابط مختصر مُتتبَّع |
| `deal.created` | عند إنشاء صفقة في إدارة المبيعات (باقة Pro، راجع [واجهة إدارة المبيعات](/docs/api/crm-deals)) |
| `deal.stage_changed` | عند نقل صفقة إلى مرحلة أخرى في مسار المبيعات (باقة Pro) |
| `deal.won` | عند تحديد صفقة كرابحة (باقة Pro) |
| `deal.lost` | عند تحديد صفقة كخاسرة (باقة Pro) |
| `order.paid` | عند سداد طلب من المتجر بالكامل |
| `ticket.created` | عند فتح تذكرة دعم من فريقك أو من العميل أو من قاعدة أو من API |
| `appointment.booked` | عند حجز موعد من العميل أو من فريقك |

## الطلب

```
POST <your target_url>
Content-Type: application/json
User-Agent: WABEK-Webhooks/1.0
X-WABEK-Event: message_received
X-WABEK-Delivery: 5d1c0c3e-8f0a-4d5e-9b62-0f6f3b1e9a11
X-WABEK-Timestamp: 1763287200
X-WABEK-Signature: sha256=3f6c…e91b
```

لكل الطلبات الغلاف نفسه:

```json
{
  "event": "message_received",
  "created_at": "2026-11-16T10:00:00.000Z",
  "data": {
    "message_id": "wamid.HBgMOTY2NTAwMDAwMDAwFQIAEhggQ0Y…",
    "id": "8b0e4c4a-1f7e-4d0c-9c1e-2a7f7d1f3c55",
    "from": "966500000000",
    "name": "Sara",
    "message": "Hello!",
    "type": "text",
    "media_url": null,
    "contact_id": "2f1a…",
    "instance_id": "a71c…",
    "provider": "cloud_api"
  }
}
```

| الحقل | الوصف |
|---|---|
| `event` | اسم الحدث (وهو أيضًا في `X-WABEK-Event`) |
| `created_at` | وقت وقوع الحدث (ISO 8601) |
| `data` | حقول الحدث (أدناه) |

### حقول `data` لكل حدث

| الحدث | الحقول |
|---|---|
| `message_received` | `message_id`، `id`، `from`، `name`، `message`، `type`، `media_url`، `contact_id`، `instance_id`، `provider` (`cloud_api` / `wa_web`) |
| `message_sent` | `message_id`، `id`، `to`، `message`، `type`، `method` (`text` / `template` / `wa_web` / `media`)، `source` (`api`، `campaign`، `chatbot`، `automation`، `live_chat`، …)، `template`، `contact_id`، `campaign_id`، `instance_id` |
| `message_status` | `message_id`، `id`، `status` (`delivered` / `read` / `failed`)، `to`، `contact_id`، `campaign_id`، `instance_id`، `error` (`{code, message}` عند الفشل فقط)، `otp_id` (لرموز [إرسال رمز تحقق](/docs/api/send-otp) فقط، وتكون `id` حينها `null`) |
| `contact_created` | `contact_id`، `phone`، `name`، `email`، `tags`، `source` (`dashboard` أو `api` أو `inbound_message` أو `import` أو `form` أو `appointment` أو `extension` أو اسم المتجر أو الـ CRM المتصل) |
| `campaign_completed` | `campaign_id`، `name`، `status`، `total`، `sent`، `failed`، `completed_at` |
| `opt_out` / `opt_in` | `phone`، `contact_id`، `opted_out`، `source` (`keyword` / `dashboard` / `api` / `portal`)، `instance_id` |
| `chatbot_triggered` | `flow_id`، `flow_name`، `trigger_type`، `from`، `message`، `instance_id` |
| `link_clicked` | `link_id`، `short_code`، `url`، `clicked_at` |
| `deal.created` / `deal.won` | `deal` ([كائن الصفقة](/docs/api/crm-deals)) |
| `deal.stage_changed` | `deal`، `from_stage` `{id, name}`، `to_stage` `{id, name}` |
| `deal.lost` | `deal`، `lost_reason` |
| `order.paid` | `order`: ‏`id`، `number`، `status`، `payment_status`، `payment_method`، `currency`، `customer_name`، `customer_phone`، `contact_id`، `source`، `created_at`، `updated_at`، `total`، `amount_paid`، `subtotal`، `delivery_fee` |
| `ticket.created` | `ticket`: ‏`id`، `number`، `subject`، `description`، `priority`، `status`، `source`، `tags`، `contact_id`، `conversation_id`، `assignee_id`، `first_response_due_at`، … |
| `appointment.booked` | `appointment`: ‏`id`، `service_id`، `staff_id`، `contact_id`، `customer_name`، `customer_phone`، `customer_email`، `starts_at`، `ends_at`، `status`، `source`، `currency`، `notes`، `created_at`، `price`، `deposit_amount` |

يُرسل `message_received` للرسائل فقط، لا للتفاعلات ولا الرسائل المعدّلة أو المحذوفة ولا تصويت الاستطلاعات ولا المكالمات الفائتة. وعندما تحمل رسالة من إحدى القنوات عدة ملفات يكون `media_url` أولها، وتضم `attachments` الملفات كلها (`url` و`mime` و`filename`). وعندما يُخفي واتساب رقم العميل يكون `from` معرّف واتساب المنتهي بـ `@lid` بدلًا من رقم الهاتف.

للإرسال التجريبي (زر **Test**) الترويسات والغلاف نفسها مع الحقل `"test": true`.

## التحقق من التوقيع

لكل اشتراك سرّ خاص به (`whsec_…`) يُعرض **مرة واحدة** عند إنشاء الـ webhook. استخدم زر **🔑 Secret** في صفحة Integrations لتوليد سرّ جديد (يتوقف السرّ القديم فورًا). للـ webhooks التي أُنشئت قبل إضافة التوقيع سرّ أيضًا؛ ولّد سرًّا جديدًا لتطّلع عليه.

التوقيع هو HMAC-SHA256 بالترميز الست عشري للطابع الزمني، ثم نقطة، ثم جسم الطلب **الخام**:

```
X-WABEK-Signature: sha256=hex( HMAC_SHA256(secret, X-WABEK-Timestamp + "." + raw_body) )
```

1. اقرأ الجسم الخام قبل تحليل JSON.
2. أعد حساب التوقيع وقارنه بمقارنة ثابتة الزمن.
3. ارفض الطلبات التي يبعد `X-WABEK-Timestamp` فيها أكثر من 5 دقائق عن ساعتك (حماية من إعادة الإرسال).
4. استخدم `X-WABEK-Delivery` لتجاهل تسليم عالجته من قبل (إعادة المحاولة تستخدم المعرّف نفسه).

```javascript
// Node.js / Express
import crypto from "node:crypto";
import express from "express";

const app = express();

app.post("/hooks/wabek", express.raw({ type: "application/json" }), (req, res) => {
  const ts = req.get("X-WABEK-Timestamp") || "";
  const sig = req.get("X-WABEK-Signature") || "";
  const expected = "sha256=" + crypto
    .createHmac("sha256", process.env.WABEK_WEBHOOK_SECRET)
    .update(`${ts}.${req.body}`)
    .digest("hex");
  const ok = sig.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  if (!ok || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return res.sendStatus(401);

  const event = JSON.parse(req.body.toString("utf8"));
  res.sendStatus(204);               // answer fast, process afterwards
  console.log(event.event, event.data);
});

app.listen(3000);
```

```php
<?php
$raw    = file_get_contents('php://input');
$ts     = $_SERVER['HTTP_X_WABEK_TIMESTAMP'] ?? '';
$sig    = $_SERVER['HTTP_X_WABEK_SIGNATURE'] ?? '';
$secret = getenv('WABEK_WEBHOOK_SECRET');

$expected = 'sha256=' . hash_hmac('sha256', $ts . '.' . $raw, $secret);
if (!hash_equals($expected, $sig) || abs(time() - (int) $ts) > 300) {
    http_response_code(401);
    exit;
}
$event = json_decode($raw, true);
http_response_code(204);
error_log('WABEK ' . $event['event']);
```

```python
import hashlib, hmac, json, os, time
from flask import Flask, abort, request

app = Flask(__name__)

@app.post("/hooks/wabek")
def wabek_hook():
    raw = request.get_data()                       # raw bytes
    ts = request.headers.get("X-WABEK-Timestamp", "")
    sig = request.headers.get("X-WABEK-Signature", "")
    mac = hmac.new(os.environ["WABEK_WEBHOOK_SECRET"].encode(), f"{ts}.".encode() + raw, hashlib.sha256)
    if not hmac.compare_digest("sha256=" + mac.hexdigest(), sig) or abs(time.time() - int(ts or 0)) > 300:
        abort(401)
    event = json.loads(raw)
    print(event["event"], event["data"])
    return "", 204
```

## سلوك التسليم

| الخاصية | القيمة |
|---|---|
| البروتوكول | `https://` فقط، إلى عنوان عام (يُتحقق منه في كل تسليم وكل إعادة توجيه) |
| المهلة | 5 ثوانٍ |
| النجاح | أي استجابة `2xx` |
| إعادة المحاولة | يُعاد التسليم الفاشل بفواصل متزايدة — نحو 1 و5 و15 و60 و180 دقيقة — حتى 6 محاولات إجمالًا، بمعرّف `X-WABEK-Delivery` نفسه |
| الحد الأقصى | 100 Webhook لكل حساب |
| الإيقاف التلقائي | بعد 25 فشلًا متتاليًا يُوقف الـ Webhook مؤقتًا ويصلك إشعار |
| حجم الاستجابة المقروءة | حتى 64 كيلوبايت |

أعد استجابة `2xx` بسرعة، ونفّذ المعالجة الثقيلة في الخلفية. قد يصل التسليم أكثر من مرة أو بغير ترتيب، فاجعل معالجتك متساوية الأثر (idempotent).

### الـ Webhook الموقوف مؤقتًا

يتوقف الـ Webhook مؤقتًا إذا أوقفته أنت، أو تلقائيًا بعد 25 فشلًا متتاليًا. لا تُسجَّل أحداث جديدة أثناء الإيقاف. أما الأحداث التي كانت تنتظر إعادة المحاولة فتبقى حتى 3 أيام: يظهر عددها بجانب الـ Webhook، ويرسلها زر **استئناف** واحدًا تلو الآخر. وبعد 3 أيام، أو عند حذف الـ Webhook، تُسجَّل كفاشلة.

## اختبار الرابط

اضغط **🧪 Test** بجوار الـ webhook: ترسل WABEK حمولة تجريبية موقّعة من خوادمها وتُظهر هل أجاب رابطك بـ `2xx`. والأمر نفسه متاح عبر الواجهة التي تستخدمها لوحة التحكم:

```bash
# يتطلب جلسة لوحة التحكم
curl -X POST https://waabek.com/api/webhooks/zapier \
  -H "Authorization: Bearer $WABEK_SESSION_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "action": "test", "id": "<webhook id>" }'
```
