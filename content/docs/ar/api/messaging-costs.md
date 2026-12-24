---
title: "تكاليف المراسلة"
description: "GET /api/v1/messaging-costs — تكلفة ميتا لكل رسالة قالب مُسلَّمة، لكل حملة وجهة اتصال."
seo_description: "اعرف تكلفة كل رسالة قالب سلّمتها Meta عبر GET /api/v1/messaging-costs: حسب الفئة وبلد المستلم، ولكل حملة وجهة اتصال، من إيصالات التسليم نفسها."
section: api
order: 15
slug: api/messaging-costs
---

# تكاليف المراسلة

```
GET /api/v1/messaging-costs
```

يعيد تكلفة كل رسالة احتسبتها ميتا (أو سلّمتها مجاناً)، مسجّلة من إيصالات التسليم. منذ 1 يوليو 2025 تحتسب ميتا كل رسالة قالب مُسلَّمة حسب الفئة (تسويق، خدمية، مصادقة) وسوق المستلم. المبالغ **بالدولار الأمريكي** وفق الأسعار المعروضة في صفحة **تكاليف المراسلة** في لوحة التحكم؛ وفاتورة ميتا هي المبلغ النهائي.

يتطلب مفتاح API بصلاحية **send** وباقة تتضمن **تكلفة المراسلة** (Pro فأعلى).

## معاملات الاستعلام

| المعامل | النوع | الوصف |
|---|---|---|
| `from` | ISO 8601 | بداية الفترة. الافتراضي: 30 يوماً قبل `to` |
| `to` | ISO 8601 | نهاية الفترة. الافتراضي: الآن. بحد أقصى 31 يوماً بعد `from` |
| `campaign_id` | UUID | هذه الحملة فقط |
| `contact_id` | UUID | جهة الاتصال هذه فقط |
| `limit` | عدد صحيح | عدد الصفوف في الصفحة، `1`–`1000`. الافتراضي `500` |
| `offset` | عدد صحيح | عدد الصفوف المتخطاة. الافتراضي `0` |

## الاستجابة

`200 OK`

```json
{
  "from": "2026-11-10T00:00:00.000Z",
  "to": "2026-12-10T00:00:00.000Z",
  "currency": "USD",
  "total_rows": 1680,
  "limit": 500,
  "offset": 0,
  "page_total": 22.4815,
  "costs": [
    {
      "wa_message_id": "wamid.HBgMOTY2NTAxMjM0NTY3FQIAERgSQ0E2",
      "campaign_id": "9b8a7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d",
      "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
      "instance_id": "3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c",
      "market": "SA",
      "category": "marketing",
      "pricing_type": "regular",
      "billable": true,
      "amount": 0.0455,
      "currency": "USD",
      "created_at": "2026-12-09T18:02:11.000Z"
    }
  ]
}
```

| الحقل | النوع | الوصف |
|---|---|---|
| `market` | نص | سوق التسعير لدى ميتا: رمز دولة (`SA` و`AE` و`EG` …) أو منطقة (`REST_OF_MIDDLE_EAST` و`NORTH_AMERICA` …) |
| `category` | نص | `marketing` أو `utility` أو `authentication` أو `authentication_international` أو `service` |
| `pricing_type` | نص أو null | من ميتا: `regular` أو `free_customer_service` أو `free_entry_point` |
| `billable` | منطقي | `false` عندما لم تحتسب ميتا الرسالة |
| `amount` | رقم | التكلفة بالدولار (0 عندما لا تُحتسب) |
| `page_total` | رقم | مجموع `amount` في هذه الصفحة |

## الأخطاء

| الحالة | `code` | متى |
|---|---|---|
| `400` | `invalid_range` | الفترة بين `from` و`to` أطول من 31 يوماً |
| `403` | `plan_feature` | باقتك لا تتضمن تكلفة المراسلة |
| `403` | `permission_denied` | المفتاح لا يملك صلاحية `send` |
