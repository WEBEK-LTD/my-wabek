---
title: "المبيعات: الكائنات المخصّصة والفروع"
description: "‎/api/v1/crm/objects و‎/api/v1/crm/branches — عرّف أنواع سجلات خاصة بك (عقار، سيارة، دورة…) وأضف سجلات، وانسب جهات الاتصال والصفقات والطلبات والمواعيد إلى فرع."
section: api
order: 16
slug: api/crm-objects-branches
---

# المبيعات: الكائنات المخصّصة والفروع

- المصادقة: مفتاح API في الترويسة `X-API-Key` (أو `Authorization: Bearer <key>`).
- صلاحيات المفتاح: `crm:read` لطلبات `GET`، و`crm:write` لطلبات `POST` و`PATCH` و`DELETE`.
- الباقات: الكائنات المخصّصة في باقة **Business** (‏20 نوعًا)؛ الفروع في **Pro** (‏5 فروع) و**Business** (بلا حد). غير ذلك يُعيد `403` مع `code: "plan_feature"`.

## الكائنات المخصّصة

لنوع الكائن مفتاح (`property`) وأسماء وحقول مكتوبة النوع والروابط المسموحة لسجلاته. أنواع الحقول هي نفسها أنواع الحقول المخصّصة لجهات الاتصال: `text` و`number` و`date` ‏(YYYY-MM-DD) و`select` (أحد `options`) و`currency` (مع رمز `currency` من 3 أحرف) و`file` (رابط `https://`). تُعاد القيم كنصوص موحّدة (`"1250000.00"` للمبالغ).

### تعريف كائن (آمن للتكرار)

```
POST /api/v1/crm/objects
{
  "key": "property", "label": "Property", "label_plural": "Properties", "icon": "home",
  "fields": [
    { "key": "address", "label": "Address", "type": "text", "required": true },
    { "key": "price", "label": "Price", "type": "currency", "currency": "SAR" },
    { "key": "kind", "label": "Kind", "type": "select", "options": ["Villa", "Flat"] }
  ],
  "primary_field": "address",
  "relations": { "contact": true, "company": false, "deal": true }
}
```

يُعيد `201 { "object": …, "created": true }`. إرسال المفتاح نفسه مرة أخرى يضيف الحقول الناقصة فقط ويُعيد `200 { "created": false }` — وتبقى الحقول التي عدّلها الحساب كما هي. ‏`GET /api/v1/crm/objects` يعرض الكائنات مع `records_count`.

قيمة `icon` واحدة من: `cube` و`home` و`car` و`academic` و`calendar` و`key` و`briefcase` و`truck` و`wrench` و`heart` و`shopping` و`document` و`map` و`tag`.

### السجلات

```
GET    /api/v1/crm/objects/{key}/records?search=&contact_id=&company_id=&deal_id=&page=1&limit=50
POST   /api/v1/crm/objects/{key}/records
GET    /api/v1/crm/objects/{key}/records/{id}
PATCH  /api/v1/crm/objects/{key}/records/{id}
DELETE /api/v1/crm/objects/{key}/records/{id}
```

```json
POST /api/v1/crm/objects/property/records
{ "values": { "address": "Olaya St 12", "price": "1250000", "kind": "Villa" }, "contact_id": "b6d8…", "external_id": "MLS-4411" }
```

مع `external_id` يحدّث طلب `POST` الثاني السجل نفسه بدل إضافة سجل جديد. القيم غير الصالحة تُعيد `400` مع `code: "invalid_values"` و`errors: [{ "field": "price", "error": "not_a_number" }]` (‏`required` و`not_a_number` و`not_a_date` و`not_an_option` و`not_a_url` و`unknown_field`). الربط غير المسموح للكائن، أو بسجل من حساب آخر، يُعيد `400 invalid_link`.

## الفروع

```
GET  /api/v1/crm/branches
POST /api/v1/crm/branches/assign
{ "entity": "contacts", "ids": ["b6d8…", "c7e9…"], "branch_id": "9a1b…" }
```

قيمة `entity` واحدة من: `contacts` و`deals` و`orders` (طلبات المتجر) و`cod_orders` (طلبات الدفع عند الاستلام/المتاجر) و`appointments`. ‏`branch_id: null` يزيل الفرع. ← `{ "changed": 2 }`.

لكل فرع `name` و`code` و`region` و`address` و`hours` (‏`{ "mon": [{ "open": "09:00", "close": "17:00" }], … }` بتوقيت `timezone` الخاص بالفرع) و`phone` و`instance_id` (رقم واتساب الذي يرد عليه). جهات الاتصال والطلبات التي تصل على رقم الفرع تُنسب إليه تلقائيًا.

تقبل نقاط القوائم في لوحة التحكم `branch=<id>` (أو `branch=none`)؛ ويرى أعضاء الفريق المعيَّنون في فروع سجلات فروعهم فقط.
