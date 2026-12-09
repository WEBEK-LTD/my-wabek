---
title: "Trigger (لأدوات الأتمتة)"
description: "POST /api/webhooks/trigger — إرسال رسالة من Zapier أو Make أو أي أداة أتمتة، مع إطلاق Webhook الحدث message_sent."
section: api
order: 11
slug: api/trigger
---

# Trigger (لأدوات الأتمتة)

```
POST /api/webhooks/trigger
```

نقطة إرسال مخصّصة لأدوات الأتمتة مثل Zapier وMake. بعد نجاح الإرسال تُطلق [Webhooks الصادرة](/docs/api/outgoing-webhooks) المسجّلة للحدث `message_sent`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك. **هذه النقطة لا تقبل** `Authorization: Bearer` ولا المفتاح في الرابط. |
| `Content-Type` | `application/json` |

## جسم الطلب

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `to` | string | نعم | رقم المستلم بالصيغة الدولية |
| `message` | string | نعم | نص الرسالة، **4096** حرفًا كحد أقصى. يمكن أن يحتوي على متغيرات (أدناه) |
| `instance_id` | string | لا | معرّف الرقم المرسِل. الافتراضي: رقمك **الافتراضي**، وإلا أقدم رقم متصل |
| `variables` | object | لا | قيم إضافية للمتغيرات، مثل `{"order": "1042"}`. حتى 50 مفتاحًا (حروف وأرقام و`_ . -`، 60 حرفًا كحد أقصى)، والقيم نصوص أو أرقام (1000 حرف كحد أقصى). تتقدّم على القيم المحفوظة في جهة الاتصال |

## المتغيرات

تُستبدل `{{name}}` و`{{phone}}` وأي `{{key}}` في `message` قبل الإرسال، كما في الحملات:

- `{{name}}`: قيمة `variables.name`، وإلا اسم جهة الاتصال المحفوظة بهذا الرقم، وإلا الرقم نفسه؛
- `{{phone}}`: رقم المستلم؛
- `{{key}}`: قيمة `variables.key`، وإلا الحقل المخصّص `key` المحفوظ في جهة الاتصال.

لا يُفرَّق بين الحروف الكبيرة والصغيرة في المفاتيح. يُستبدل `{{key}}` غير المعروف بلا شيء (ويبقى `{key}` بقوسين مفردين كما هو). إذا أصبحت الرسالة فارغة بعد الاستبدال فلا يُرسل شيء (`400`).

```json
{
  "to": "966500000000",
  "message": "مرحبًا {{name}}، طلبك رقم {{order}} في الطريق.",
  "variables": { "order": "1042" }
}
```

> **تحذير:** على أرقام Cloud API، إذا كان المستلم خارج نافذة الـ 24 ساعة فلا يُرسل شيء، ويُعاد `422` بالرمز `outside_window` (لا ترسل WABEK قالبًا مختلفًا بدل نصك أبدًا). استخدم [إرسال رسالة](/docs/api/send-message) مع `template` لهؤلاء المستلمين. راجع [نافذة الـ 24 ساعة](/docs/getting-started/messaging-window).

يحتاج المفتاح صلاحية `send` (وإلا `403` بالرمز `permission_denied`).

## الاستجابة

`200 OK`

```json
{
  "success": true,
  "message_id": "wamid.HBgMOTY2NTAwMDAwMDAwFQIAERgSQzE2...",
  "instance_id": "3f1c2a7e-0000-4000-8000-000000000000"
}
```

`instance_id` هو الرقم الذي أُرسلت منه الرسالة.

## الأخطاء

| الحالة | `error` | السبب |
|---|---|---|
| `400` | `to and message required` | حقل ناقص |
| `400` | `message is too long (max 4096 characters)` | `message` أطول من 4096 حرفًا |
| `400` | `message is empty after filling in the placeholders` | لم يبقَ نص للإرسال |
| `401` | `API key required` | ترويسة `X-API-Key` مفقودة |
| `401` | `Invalid API key` | مفتاح غير صالح |
| `403` | سبب المنع | حد الباقة، أو إلغاء اشتراك، أو حظر؛ وأيضًا `plan_no_api` / `permission_denied` |
| `404` | `No connected WhatsApp instance` | لا يوجد رقم متصل |
| `405` | `Method not allowed` | الطريقة ليست POST |
| `422` | `Recipient is outside the 24-hour messaging window; …` (الرمز `outside_window`) | رقم Cloud API والمستلم خارج نافذة 24 ساعة |
| `429` | `Too many requests` مع `Retry-After` | تجاوزت حد الطلبات |
| `502` | سبب الفشل | رفض مزوّد واتساب الرسالة |

## أمثلة

```bash
curl -X POST https://waabek.com/api/webhooks/trigger \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "to": "966500000000", "message": "Thanks for filling in our form!" }'
```

```javascript
const res = await fetch("https://waabek.com/api/webhooks/trigger", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.WABEK_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    to: "966500000000",
    message: "Thanks for filling in our form!",
  }),
});
console.log(res.status, await res.json());
```

```php
<?php
$ch = curl_init('https://waabek.com/api/webhooks/trigger');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'X-API-Key: ' . getenv('WABEK_API_KEY'),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS     => json_encode([
        'to'      => '966500000000',
        'message' => 'Thanks for filling in our form!',
    ]),
]);
echo curl_exec($ch);
curl_close($ch);
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/webhooks/trigger",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={"to": "966500000000", "message": "Thanks for filling in our form!"},
    timeout=30,
)
print(resp.status_code, resp.json())
```
