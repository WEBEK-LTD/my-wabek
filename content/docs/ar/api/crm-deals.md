---
title: "إدارة المبيعات: الصفقات ومسارات المبيعات"
description: "GET/POST /api/v1/crm/deals — اعرض الصفقات وأنشئها وانقلها وحدّدها كرابحة أو خاسرة، واقرأ مسارات مبيعاتك من أنظمتك."
section: api
order: 14
slug: api/crm-deals
---

# إدارة المبيعات: الصفقات ومسارات المبيعات

```
GET    /api/v1/crm/pipelines
GET    /api/v1/crm/deals
POST   /api/v1/crm/deals
GET    /api/v1/crm/deals/{id}
PATCH  /api/v1/crm/deals/{id}
DELETE /api/v1/crm/deals/{id}
POST   /api/v1/crm/deals/{id}/notes
```

اقرأ صفقات إدارة المبيعات (لوحة التحكم ← المبيعات ← الصفقات) وحدّثها من أنظمتك: أنشئ صفقة عند إرسال نموذج طلب، وانقلها إلى مرحلة أخرى عند دفع الفاتورة، وحدّدها كرابحة أو خاسرة، واقرأ مسارات المبيعات ومراحلها.

> **ملاحظة:** تحتاج واجهة إدارة المبيعات البرمجية وأحداث `deal.*` إلى باقة تتضمنها (Pro فما فوق). الباقات الأخرى تحصل على `403` مع الرمز `crm_api_disabled`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات `POST` و`PATCH`) |

المفاتيح ذات الصلاحيات المحددة تحتاج `crm:read` لطلبات `GET` و`crm:write` لبقية الطلبات (و`crm:write` تشمل `crm:read`). المفاتيح بدون صلاحيات محددة لها وصول كامل. راجع [مفاتيح API](/docs/security/api-keys).

## مسارات المبيعات

يعيد `GET /api/v1/crm/pipelines` مسارات مبيعاتك مع مراحلها مرتبة. لكل حساب مسار واحد على الأقل دائمًا، ويُنشأ الأول تلقائيًا.

```json
{
  "pipelines": [
    {
      "id": "0b7f1c52-6a3e-4d0e-9a51-3f2f6c1d9e10",
      "name": "Sales pipeline",
      "currency": "USD",
      "is_default": true,
      "position": 0,
      "stages": [
        { "id": "5c0d2b7e-3a4f-4b8e-8f61-2d9e0c7a1b34", "name": "New lead", "position": 0, "color": "#0EA5E9", "probability": 10 },
        { "id": "9e4a7c21-8b5d-4f3e-a2c6-7d1b0e9f5a62", "name": "Qualified", "position": 1, "color": "#14B8A6", "probability": 25 }
      ]
    }
  ]
}
```

الحقل `probability` هو احتمال الربح في المرحلة (من 0 إلى 100)، ويُستخدم في التوقع المرجّح.

## كائن الصفقة

| الحقل | النوع | الوصف |
|---|---|---|
| `id` | string | معرّف الصفقة |
| `title` | string | اسم الصفقة (من 1 إلى 200 حرف) |
| `value` | number | المبلغ، بحد أقصى منزلتين عشريتين |
| `currency` | string | رمز ISO 4217، مثل `USD` و`SAR` |
| `status` | string | `open` أو `won` أو `lost` |
| `pipeline_id` | string | مسار المبيعات |
| `stage_id` | string | المرحلة الحالية (مرحلة من `pipeline_id`) |
| `probability` | number \| null | احتمال ربح مخصّص (من 0 إلى 100)؛ `null` = احتمال المرحلة |
| `expected_close_date` | string \| null | `YYYY-MM-DD` |
| `owner_member_id` | string \| null | صاحب الحساب أو عضو الفريق المسؤول عن الصفقة |
| `contact_id` | string \| null | جهة الاتصال |
| `conversation_id` | string \| null | محادثة صندوق الوارد التي جاءت منها الصفقة |
| `lost_reason` | string \| null | سبب الخسارة (عندما تكون `status: lost` فقط) |
| `source` | string | المصدر: `manual` أو `inbox` أو `api` أو غيرها (الصفقات المُنشأة عبر API تأخذ `api` افتراضيًا) |
| `notes` | string \| null | الوصف |
| `created_at`، `updated_at`، `stage_changed_at`، `closed_at` | string | أوقات بصيغة ISO (يُضبط `closed_at` عند الربح أو الخسارة) |
| `contact` | object \| null | `{ id, name, phone, email }` |
| `owner_member` | object \| null | `{ id, name, email }` |

## عرض الصفقات

`GET /api/v1/crm/deals`

| المعامل | الوصف |
|---|---|
| `pipeline_id`، `stage_id` | التصفية حسب المسار أو المرحلة |
| `status` | `open` أو `won` أو `lost` أو `all` (الافتراضي `all`) |
| `owner_member_id` | معرّف عضو، أو `none` للصفقات بدون مسؤول |
| `contact_id`، `conversation_id` | صفقات جهة اتصال أو محادثة |
| `q` | نص موجود في اسم الصفقة |
| `created_from`، `created_to` | نطاق تاريخ الإنشاء، `YYYY-MM-DD`، بالمنطقة الزمنية للحساب |
| `close_from`، `close_to` | نطاق تاريخ الإغلاق المتوقع، `YYYY-MM-DD` |
| `sort` | `created_at` (الافتراضي)، `updated_at`، `value`، `expected_close_date`، `position`، `title`، `stage`، `owner`، `probability` |
| `order` | `asc` أو `desc` |
| `limit`، `offset` | حجم الصفحة (من 1 إلى 500، الافتراضي 100) والإزاحة |

```json
{ "deals": [ { "id": "…", "title": "50 units for Al Noor Store", "value": 1500, "currency": "USD", "status": "open" } ], "total": 1, "limit": 100, "offset": 0 }
```

## إنشاء صفقة

`POST /api/v1/crm/deals` ← `201 { "deal": { … } }`

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `title` | string | نعم | اسم الصفقة |
| `value` | number \| string | لا | المبلغ (الافتراضي `0`) |
| `currency` | string | لا | الافتراضي: عملة المسار |
| `pipeline_id` | string | لا | الافتراضي: مسارك الافتراضي |
| `stage_id` | string | لا | الافتراضي: أول مرحلة في المسار. إرسال `stage_id` وحده يحدد مساره تلقائيًا. |
| `contact_id` | string | لا | جهة اتصال الصفقة |
| `conversation_id` | string | لا | محادثة صندوق الوارد؛ تُستخدم جهة اتصالها إذا لم يُرسل `contact_id` |
| `owner_member_id` | string | لا | صاحب الحساب أو عضو نشط في الفريق |
| `probability` | number | لا | من 0 إلى 100 |
| `expected_close_date` | string | لا | `YYYY-MM-DD` |
| `source` | string | لا | حتى 40 حرفًا (الافتراضي `api`) |
| `notes` | string | لا | الوصف، حتى 10,000 حرف |

كل صفقة مفتوحة تُحتسب ضمن حد الصفقات المفتوحة في باقتك؛ أما الصفقات الرابحة والخاسرة فلا تُحتسب. يُطلق حدث `deal.created`.

## عرض صفقة وتعديلها وحذفها

`GET /api/v1/crm/deals/{id}` ← `{ "deal": { … }, "activities": [ … ] }` — و`activities` هو سجل نشاط الصفقة، الأحدث أولًا (`type`: `created`، `stage_changed`، `value_changed`، `status_changed`، `owner_changed`، `updated`، `note`).

`PATCH /api/v1/crm/deals/{id}` (ويُقبل `PUT` أيضًا) يقبل أي حقل من طلب الإنشاء، إضافة إلى:

| الحقل | الوصف |
|---|---|
| `stage_id` | نقل الصفقة إلى هذه المرحلة (يُطلق `deal.stage_changed`). مع `pipeline_id` جديد وبدون `stage_id` تنتقل الصفقة إلى أول مرحلة في ذلك المسار. |
| `status` | `won` (يُطلق `deal.won`) أو `lost` (يُطلق `deal.lost`) أو `open` لإعادة الفتح. إعادة الفتح تُحتسب ضمن حد الصفقات المفتوحة مجددًا. |
| `lost_reason` | السبب عندما تكون `status` هي `lost` (حتى 500 حرف) |

أرسل `null` لمسح حقل اختياري. كل تغيير يُسجَّل في سجل نشاط الصفقة.

`DELETE /api/v1/crm/deals/{id}` ← `{ "success": true }` يحذف الصفقة وسجل نشاطها.

`POST /api/v1/crm/deals/{id}/notes` مع `{ "body": "Called, sending the quote today" }` يضيف ملاحظة إلى سجل النشاط ← `201 { "note": { … } }`.

## الأخطاء

تحتوي الأخطاء على `error` (نص بالإنجليزية) و`code`.

| الحالة | `code` | السبب |
|---|---|---|
| `400` | `invalid` | حقل مفقود أو غير صالح؛ يسردها `fields`، مثل `[{"field":"value","code":"invalid"}]` |
| `401` | `unauthorized` | مفتاح API غير صالح |
| `403` | `crm_api_disabled` / `crm_disabled` | باقتك لا تتضمن واجهة إدارة المبيعات / إدارة المبيعات (`upgrade_required: true`) |
| `403` | `plan_limit_open_deals` | وصلت إلى حد الصفقات المفتوحة في باقتك (`limit` و`current`) |
| `403` | `permission_denied` | المفتاح لا يملك `crm:read` / `crm:write` |
| `404` | `not_found` | لا توجد صفقة بهذا المعرّف في حسابك |
| `429` | `rate_limited` | أكثر من 100 طلب في الدقيقة لهذا المفتاح |

## Webhooks

اشترك في هذه الأحداث من لوحة التحكم ← التكاملات ← [Webhooks الصادرة](/docs/api/outgoing-webhooks):

| الحدث | متى يُرسل | `data` |
|---|---|---|
| `deal.created` | عند إنشاء صفقة (من لوحة التحكم أو صندوق الوارد أو API) | `deal` |
| `deal.stage_changed` | عند نقل صفقة إلى مرحلة أخرى | `deal`، `from_stage` `{id, name}`، `to_stage` `{id, name}` |
| `deal.won` | عند تحديد صفقة كرابحة | `deal` |
| `deal.lost` | عند تحديد صفقة كخاسرة | `deal`، `lost_reason` |

## أمثلة

```bash
curl -X POST https://waabek.com/api/v1/crm/deals \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "50 units for Al Noor Store",
    "value": 1500,
    "currency": "USD",
    "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    "expected_close_date": "2027-01-15"
  }'

curl -X PATCH https://waabek.com/api/v1/crm/deals/DEAL_ID \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "status": "won" }'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/crm/deals", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.WABEK_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    title: "50 units for Al Noor Store",
    value: 1500,
    currency: "USD",
    contact_id: "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
    expected_close_date: "2027-01-15",
  }),
});
const { deal, error } = await res.json();
console.log(res.ok ? deal.id : error);
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/crm/deals');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'X-API-Key: ' . getenv('WABEK_API_KEY'),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS     => json_encode([
        'title'               => '50 units for Al Noor Store',
        'value'               => 1500,
        'currency'            => 'USD',
        'contact_id'          => 'b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f',
        'expected_close_date' => '2027-01-15',
    ]),
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);

echo $data['deal']['id'] ?? $data['error'];
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/v1/crm/deals",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={
        "title": "50 units for Al Noor Store",
        "value": 1500,
        "currency": "USD",
        "contact_id": "b6d8f0c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
        "expected_close_date": "2027-01-15",
    },
    timeout=30,
)
data = resp.json()
print(data["deal"]["id"] if resp.ok else data["error"])
```
