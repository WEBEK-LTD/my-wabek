---
title: "إرسال عقد للتوقيع الإلكتروني"
description: "POST /api/v1/contracts — إنشاء عقد من قالب وإرسال رابط التوقيع عبر واتساب."
seo_description: "أنشئ عقدًا من قالب جاهز عبر POST /api/v1/contracts، واملأ متغيراته، وأرسل للعميل رابطًا على واتساب ليوقّعه من هاتفه بعد تأكيد رمز لمرة واحدة."
section: api
order: 40
slug: api/contracts-create
---

# إرسال عقد للتوقيع الإلكتروني

```
POST /api/v1/contracts
```

ينشئ عقدًا من أحد قوالبك (لوحة التحكم ← إدارة العملاء ← العقود ← القوالب)، ويملأ متغيراته `{{variables}}`، ويرسل رابط التوقيع إلى واتساب العميل من رقمك. يفتح العميل الرابط على هاتفه، ويؤكد رمزًا لمرة واحدة يُرسل إلى رقم واتساب نفسه، ثم يرسم توقيعه أو يكتبه. تحصل على ملف PDF موقّع مع سجل تدقيق (الأوقات، عناوين IP، الجهاز، بصمة SHA-256 للمستند) يُحفظ في ملف جهة الاتصال.

يتطلب باقة تتضمن التوقيع الإلكتروني (Business) ومفتاح API بصلاحية `send`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` |

## جسم الطلب

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `template_id` | string | نعم | معرّف القالب |
| `phone` | string | نعم* | رقم واتساب الموقّع مع رمز الدولة (`966501234567`، ويُرفض الرقم الذي يبدأ بصفر واحد). *أو `contact_id`. تُنشأ جهة اتصال جديدة إذا لم يكن الرقم في جهات اتصالك. |
| `contact_id` | string | لا | جهة اتصال موجودة بدلًا من `phone` |
| `signer_name` | string | لا | اسم الموقّع (افتراضيًا اسم جهة الاتصال) |
| `title` | string | لا | عنوان العقد (افتراضيًا اسم القالب) |
| `variables` | object | لا | قيم متغيرات القالب، مثل `{"amount": "1,200 SAR"}`. تُملأ `contact_name` و`contact_phone` و`contact_email` و`company_name` و`date` تلقائيًا. |
| `language` | string | لا | `en` أو `ar` أو `fr` أو `tr` (افتراضيًا لغة القالب) — تُستخدم في صفحة التوقيع والرسائل |
| `expires_days` | number | لا | صلاحية الرابط بالأيام، من 1 إلى 90 (الافتراضي 14) |
| `send` | boolean | لا | `false` ينشئ مسودة دون إرسال (الافتراضي `true`) |

## الاستجابة

`201 Created`

```json
{
  "contract": {
    "id": "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b",
    "title": "Annual maintenance agreement",
    "status": "sent",
    "language": "en",
    "signer_name": "Omar Haddad",
    "signer_phone": "966501234567",
    "sent_at": "2026-12-10T10:00:00.000Z",
    "expires_at": "2026-12-24T10:00:00.000Z",
    "body_hash": "3b7e0c4a91d2f8e65c0a7b39d1e4f2a8c6b05d9e7f13a2c48b6d0e9f1a3c5b72",
    "has_pdf": false
  },
  "signing_url": "https://waabek.com/sign/Qm9vZ2xlLWlzLWEtdG9rZW4tZXhhbXBsZQ",
  "delivered": true,
  "delivery_error": null
}
```

| الحقل | النوع | الوصف |
|---|---|---|
| `contract` | object | العقد (انظر [جلب عقد](/docs/api/contracts-get)) |
| `signing_url` | string | رابط التوقيع. يُعاد هنا فقط — أي إرسال جديد يستبدله. |
| `delivered` | boolean | هل قبل واتساب الرسالة. تكون `false` مع رقم Cloud API إذا لم يراسلك العميل خلال آخر 24 ساعة: شارك `signing_url` بطريقة أخرى. |
| `delivery_error` | string \| null | سبب عدم التسليم (`outside_window` أو `no_instance` أو `opted_out`…) |

## الأخطاء

| الحالة | `code` | السبب |
|---|---|---|
| `400` | `template_required` / `phone_required` | حقل ناقص أو رقم هاتف بلا رمز الدولة |
| `400` | `missing_variables` (مع `missing: [...]`) | متغير في القالب بلا قيمة |
| `401` | — | مفتاح API غير صالح |
| `403` | `plan_feature` | باقتك لا تتضمن التوقيع الإلكتروني. وأيضًا `plan_no_api` / `permission_denied` |
| `404` | `template_not_found` / `contact_not_found` | معرّف غير معروف |
| `429` | `rate_limited` | تجاوز حد الطلبات |

## أمثلة

```bash
curl -X POST https://waabek.com/api/v1/contracts \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "template_id": "2a4c6e80-1b3d-4f50-9a7c-0e2d4f6a8b1c",
    "phone": "966501234567",
    "signer_name": "Omar Haddad",
    "variables": { "amount": "1,200 SAR", "address": "Villa 12" }
  }'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/contracts", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.WABEK_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    template_id: "2a4c6e80-1b3d-4f50-9a7c-0e2d4f6a8b1c",
    phone: "966501234567",
    signer_name: "Omar Haddad",
    variables: { amount: "1,200 SAR", address: "Villa 12" },
  }),
});
const data = await res.json();
console.log(res.ok ? data.signing_url : data.error);
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/contracts');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'X-API-Key: ' . getenv('WABEK_API_KEY'),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS     => json_encode([
        'template_id' => '2a4c6e80-1b3d-4f50-9a7c-0e2d4f6a8b1c',
        'phone'       => '966501234567',
        'signer_name' => 'Omar Haddad',
        'variables'   => ['amount' => '1,200 SAR', 'address' => 'Villa 12'],
    ]),
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);

echo $data['signing_url'] ?? $data['error'];
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/v1/contracts",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={
        "template_id": "2a4c6e80-1b3d-4f50-9a7c-0e2d4f6a8b1c",
        "phone": "966501234567",
        "signer_name": "Omar Haddad",
        "variables": {"amount": "1,200 SAR", "address": "Villa 12"},
    },
    timeout=30,
)
data = resp.json()
print(data.get("signing_url") or data.get("error"))
```
