---
title: "تطبيقا Zapier وMake"
description: "مشغّلات REST hook وإجراءات لـ Zapier وMake: جهة اتصال جديدة، تغيّر مرحلة صفقة، دفع طلب، إنشاء تذكرة، حجز موعد، وإنشاء جهات اتصال وصفقات ومهام ورسائل."
section: integrations
order: 6
slug: integrations/zapier-make
---

# تطبيقا Zapier وMake

اربط WABEK بـ Zapier أو Make دون برمجة. تبدأ الـ Zaps والسيناريوهات عند حدوث شيء في WABEK (**مشغّل**)، ويمكنها إنشاء جهات اتصال وصفقات ومهام أو إرسال رسائل واتساب (**إجراء**).

> **ملاحظة:** يتوفر Zapier وMake في باقتي **Pro** و**Business**. الباقات الأخرى تحصل على `403` `plan_feature`. للـ Webhooks اليدوية راجع [Zapier وMake وWebhooks](/docs/integrations/zapier-webhooks).

## 1. أنشئ مفتاح API

الإعدادات ← **مفاتيح API** ← مفتاح جديد. امنحه:

| الصلاحية | مطلوبة لـ |
|---|---|
| `hooks` — *Zapier وMake: المشغّلات* | كل المشغّلات واختبار الاتصال |
| `contacts:write` | إنشاء جهة اتصال أو تحديثها |
| `crm:write` | إنشاء صفقة، إنشاء مهمة |
| `send` | إرسال رسالة واتساب |

المفاتيح المحدودة ببعض الصلاحيات والتي أُنشئت قبل هذه الصلاحية يجب تعديلها لإضافة `hooks`. المفاتيح ذات الوصول الكامل تملكها مسبقًا.

## 2. أضف WABEK في Zapier أو Make

الصق المفتاح عند الطلب. إذا كان حسابك يستخدم نطاقًا خاصًا فغيّر العنوان (الافتراضي `https://waabek.com`). تظهر الـ Zaps والسيناريوهات النشطة في **التكاملات ← Zapier وMake وجداول Google** حيث يمكنك إيقافها مؤقتًا أو إزالتها.

## المشغّلات

| الحدث | متى | ملاحظات |
|---|---|---|
| `contact_created` | إضافة جهة اتصال | |
| `message_received` | رسالة واتساب من عميل | |
| `message_sent` | إرسال رسالة من WABEK | |
| `opt_out` / `opt_in` | إلغاء الاشتراك / إعادة الاشتراك | |
| `deal.created`، `deal.stage_changed`، `deal.won`، `deal.lost` | صفقات إدارة المبيعات | تتطلب واجهة إدارة المبيعات في الباقة |
| `order.paid` | سداد طلب بالكامل | المتجر |
| `ticket.created` | فتح تذكرة دعم | مكتب الدعم |
| `appointment.booked` | حجز موعد | المواعيد |

## واجهة REST hooks

كل الطلبات تأخذ `X-API-Key: <key>` (أو `Authorization: Bearer <key>`).

```
GET    /api/v1/hooks/me
GET    /api/v1/hooks/catalog
GET    /api/v1/hooks/samples?event=<event>&limit=3
GET    /api/v1/hooks
POST   /api/v1/hooks
DELETE /api/v1/hooks/{id}
```

### الاشتراك

```bash
curl -X POST https://waabek.com/api/v1/hooks \
  -H "X-API-Key: $WABEK_KEY" -H "Content-Type: application/json" \
  -d '{ "event": "order.paid", "target_url": "https://hooks.zapier.com/hooks/standard/123/abc", "source": "zapier" }'
```

```json
{ "id": "9b0f…", "event": "order.paid", "target_url": "https://hooks.zapier.com/…", "source": "zapier", "created_at": "2026-12-11T10:00:00Z", "secret": "whsec_…" }
```

يجب أن يكون `target_url` عنوان `https` عامًا. الاشتراك بنفس العنوان في نفس الحدث مرتين يعيد الاشتراك الموجود. الحد الأقصى 100 اشتراك لكل حساب.

### الإرسال

```
POST <target_url>
X-WABEK-Event: order.paid
X-WABEK-Signature: sha256=<HMAC-SHA256(secret, `${timestamp}.${body}`)>

{ "event": "order.paid", "created_at": "…", "data": { "order": { "id": "…", "number": 1042, "total": 250, "currency": "SAR", … } } }
```

يُعاد إرسال ما يفشل بفواصل متزايدة (من دقيقة إلى 3 ساعات، 6 محاولات)، ويُوقف العنوان الذي يفشل 25 مرة متتالية.

### العينات

`GET /api/v1/hooks/samples?event=deal.won` يعيد أحدث سجلاتك الحقيقية بشكل مسطّح (الكائنات المتداخلة تصبح `parent__child`)، الأحدث أولًا. يستخدمها Zapier وMake لعرض بيانات تجريبية، ويمكنك استخدامها للاستعلام الدوري.

### إلغاء الاشتراك

`DELETE /api/v1/hooks/{id}` ← `{ "deleted": true }`. لا يمكن بهذه الطريقة إلا إزالة الاشتراكات التي أُنشئت عبر الواجهة؛ ولا تتأثر الـ Webhooks التي أنشأتها من صفحة التكاملات.

## الإجراءات

تستدعي الإجراءات واجهة API العامة نفسها وبالقواعد نفسها (حدود الباقة، إلغاء الاشتراك):

| الإجراء | العنوان |
|---|---|
| إنشاء جهة اتصال أو تحديثها | `POST /api/v1/contacts` |
| إنشاء صفقة | `POST /api/v1/crm/deals` |
| إنشاء مهمة | `POST /api/v1/crm/tasks` |
| إرسال رسالة واتساب | `POST /api/v1/send` |

## الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| 401 | — | مفتاح API غير صالح |
| 403 | `permission_denied` | المفتاح لا يملك الصلاحية المذكورة في `required` |
| 403 | `plan_feature` | الباقة لا تشمل Zapier وMake |
| 400 | `invalid_event` / `invalid_target_url` | حدث غير معروف / ليس عنوان https عامًا |
| 409 | `too_many_hooks` | بلغت 100 اشتراك |
