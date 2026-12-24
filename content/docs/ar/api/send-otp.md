---
title: "إرسال رمز تحقق"
description: "POST /api/v1/otp — توليد رمز تحقق من 6 أرقام وإرساله إلى رقم واتساب."
seo_description: "أرسل رمز تحقق من 6 أرقام عبر واتساب باستخدام POST /api/v1/otp: حقول الطلب، ومدة صلاحية الرمز، ورقم الإرسال، والأخطاء، وأفضل الممارسات."
section: api
order: 7
slug: api/send-otp
---

# إرسال رمز تحقق

```
POST /api/v1/otp
```

تولّد WABEK رمزًا عشوائيًا من **6 أرقام**، وتخزّنه مُجزّأً (Hash)، وترسله إلى المستلم عبر واتساب. تحصل على `otpId` لتستخدمه لاحقًا في [التحقق من الرمز](/docs/api/verify-otp).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` |

## جسم الطلب

| الحقل | النوع | إلزامي | الوصف |
|---|---|---|---|
| `phone` | string | نعم | رقم المستلم بالصيغة الدولية (أرقام فقط). يُقبل `to` بديلًا. |
| `purpose` | string | لا | `verification` (الافتراضي)، أو `login`، أو `transaction` |
| `instance_id` | string | لا | معرّف أحد أرقامك المتصلة للإرسال منه (راجع `GET /api/v1/instances`) |
| `brand_name` | string | لا | اسم يظهر فوق الرمز في رسائل واتساب ويب، مثل اسم متجرك. حروف وأرقام ومسافات و`& ' -` فقط، 40 حرفًا كحد أقصى (يُحذف ما عدا ذلك) |

## خصائص الرمز

| الخاصية | القيمة |
|---|---|
| الطول | 6 أرقام |
| الصلاحية | 10 دقائق افتراضيًا (قد تختلف حسب إعدادات المنصة) |
| الاستخدام | مرة واحدة فقط |
| المحاولات | 5 محاولات خاطئة كحد أقصى، ثم يُلغى الرمز |
| التخزين | تجزئة بمفتاح سري (HMAC-SHA256)، لا يُخزَّن الرمز نفسه |
| حدود الإرسال | رمز واحد للرقم في الدقيقة و5 للرقم في الساعة (`429` مع `Retry-After`) |

## الرقم المرسِل

يُرسل الرمز دائمًا من أرقامك **أنت** المتصلة:

- الرقم المحدّد في `instance_id` إذا كان لك ومتصلًا؛
- وإلا رقمك **الافتراضي**؛
- وإلا رقم واتساب ويب متصل، ثم أول رقم متصل لديك.
- على أرقام Cloud API يُرسل الرمز عبر قالب **Authentication** معتمد. راجع [قالب رموز التحقق](/docs/getting-started/messaging-window).

> **ملاحظة:** نص رسالة الرمز ثابت ولا يمكن تخصيصه من هذه النقطة. إذا أردت نصًا خاصًا بعلامتك، فولّد الرمز بنفسك وأرسله عبر [إرسال رسالة](/docs/api/send-message) مع الحقل `code`.

## الاستجابة

`200 OK`

```json
{
  "success": true,
  "otpId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "messageId": "wamid.HBgMOTY2NTAwMDAwMDAwFQIAERgSQzE2..."
}
```

| الحقل | الوصف |
|---|---|
| `otpId` | معرّف الرمز، يُستخدم في [التحقق من الرمز](/docs/api/verify-otp) |
| `messageId` | معرّف الرسالة لدى واتساب (قد يكون `null` على أرقام واتساب ويب). استخدمه مع [حالة الرسالة](/docs/api/numbers-status-opt-out) |
| `warning` | يظهر عند الحاجة فقط: `recipient_unreachable` يعني أن آخر رسالة إلى هذا الرقم خلال 24 ساعة الماضية تعذّر تسليمها. يُرسل الرمز في كل الأحوال |

> **ملاحظة:** اسم الحقل في الاستجابة `otpId`، وتقبله نقطة التحقق باسم `otp_id` أو `otpId`.

## الأخطاء

| الحالة | الاستجابة | السبب |
|---|---|---|
| `400` | `{"error": "phone required"}` | الرقم مفقود |
| `400` | `{"success": false, "error": "Invalid phone number", "code": "invalid_phone"}` | الرقم أقل من 7 أرقام أو أكثر من 15 |
| `401` | `{"error": "Invalid API key"}` | مفتاح غير صالح |
| `403` | `{"success": false, "error": "Recipient has opted out", "code": "opted_out"}` | المستلم ألغى اشتراكه أو محظور في حسابك (وأيضًا `plan_no_api` / `permission_denied`) |
| `409` | `{"success": false, "error": "Failed to send verification code", "code": "no_instance"}` | لا يوجد لديك رقم واتساب متصل. وإذا لم تكن `instance_id` أحد أرقامك المتصلة تُتجاهل ويُستخدم رقمك الافتراضي |
| `429` | `{"error": "Too many requests", ...}` مع `Retry-After` | تجاوزت حد الطلبات (للرقم، أو للمفتاح في الساعة) |
| `500` | `{"success": false, "error": "Failed to send verification code", "code": "internal"}` | تعذّر إنشاء الرمز |
| `502` | `{"success": false, "error": "Failed to send verification code", "code": "template_failed"}` | رفض واتساب الرسالة. قيمة `code`: إما `template_failed` (لم ينجح أي قالب Authentication معتمد)، أو `outside_window` (لا قالب مُعدّ والمستلم خارج نافذة 24 ساعة)، أو `send_failed` |
| `502` | `{"success": false, "error": "This WhatsApp number has no approved authentication template. …", "code": "template_failed", "reason": "otp_template_missing", "templates": ["wabek_otp", "digits", …]}` | لا يوجد على رقم Cloud API أي قالب بالأسماء المجرَّبة. أنشئ قالبًا وانتظر موافقة ميتا. الحالة و`code` كما في بقية أخطاء القوالب |

عند فشل الإرسال يُلغى الرمز فلا يمكن التحقق منه أبدًا.

## عندما لا يصل الرمز

الاستجابة `200` تعني أن واتساب استلم الرسالة. قد يُبلغ واتساب لاحقًا أن التسليم تعذّر، وغالبًا لأن الرقم ليس عليه واتساب (الخطأ `131026`). لتعرف ذلك اشترك في حدث `message_status` من [Webhooks الصادرة](/docs/api/outgoing-webhooks): يحمل الحدث `otp_id` عندما تكون الرسالة رمزًا. عندما تكون `status` هي `failed` اعرض على الشخص طريقة أخرى مثل SMS أو البريد. ويظهر الفشل أيضًا في **سجل الرسائل**.

## أمثلة

```bash
curl -X POST https://waabek.com/api/v1/otp \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "phone": "966500000000", "purpose": "login" }'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/otp", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.WABEK_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ phone: "966500000000", purpose: "login" }),
});
if (!res.ok) throw new Error(`OTP send failed: ${res.status}`);
const { otpId } = await res.json();
// Store otpId in the user's server-side session, not in the browser.
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/otp');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'X-API-Key: ' . getenv('WABEK_API_KEY'),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS     => json_encode([
        'phone'   => '966500000000',
        'purpose' => 'login',
    ]),
]);
$body   = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($status === 200) {
    $_SESSION['otp_id'] = json_decode($body, true)['otpId'];
}
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/v1/otp",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={"phone": "966500000000", "purpose": "login"},
    timeout=30,
)
resp.raise_for_status()
otp_id = resp.json()["otpId"]
```

## أفضل الممارسات

- احفظ `otpId` في جلسة المستخدم على خادمك، ولا ترسله إلى المتصفح إن لم تكن بحاجة لذلك.
- حدّد على خادمك عدد طلبات الرمز لكل رقم ولكل مستخدم (مثل طلب واحد كل دقيقة)، لمنع إساءة الاستخدام واستهلاك رصيدك.
