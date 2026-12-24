---
title: "المبيعات: الشركات"
description: "‎/api/v1/crm/companies — إنشاء الشركات والبحث عنها بالنطاق وتعديلها وحذفها، وإضافة جهات الاتصال إلى شركة مع دورها."
section: api
order: 15
slug: api/crm-companies
---

# المبيعات: الشركات

تجمع الشركات الأشخاص الذين تبيع لهم داخل منشأة واحدة: يمكن لكل جهة اتصال أن تنتمي إلى شركة واحدة مع دور (مثل *مدير المشتريات*)، ويمكن ربط الصفقات بشركة. تعرض لوحة التحكم صفحة للشركة بأشخاصها وصفقاتها وطلباتها وتذاكرها.

- المصادقة: مفتاح API في الترويسة `X-API-Key` (أو `Authorization: Bearer <key>`).
- صلاحيات المفتاح: `crm:read` لطلبات `GET`، و`crm:write` لطلبات `POST` و`PATCH` و`DELETE`.
- الباقة: الشركات متاحة من باقة **Starter** (‏500 شركة؛ Pro ‏10,000؛ Business بلا حد). بدونها تُعيد الطلبات `403` مع `code: "plan_feature"`.
- حد الطلبات: 100 طلب في الدقيقة لكل مفتاح (مشترك مع بقية `/api/v1`).

## شركة واحدة لكل نطاق

النطاق هو هوية الشركة: `https://www.acme.com/about` و`acme.com` و`info@acme.com` كلها تصبح `acme.com`. لا تُقبل نطاقات البريد المجاني (gmail.com وoutlook.com …) كنطاق شركة. إنشاء شركة ثانية بالنطاق نفسه يُعيد `409` مع `code: "duplicate_domain"` والشركة الموجودة — أو يحدّثها إذا أرسلت `"upsert": true`.

## العرض والبحث

```
GET /api/v1/crm/companies?search=&industry=&size=&page=1&limit=50
GET /api/v1/crm/companies?domain=acme.com
```

```json
{
  "companies": [
    {
      "id": "3f0c…", "name": "Acme Trading", "domain": "acme.com", "website": "https://acme.com",
      "industry": "Retail", "size": "51-200", "phone": "+966 11 000 0000",
      "address": { "city": "Riyadh", "country": "SA" }, "owner_id": null, "tags": ["b2b"], "notes": null,
      "contacts_count": 4, "deals_count": 2, "created_at": "…", "updated_at": "…"
    }
  ],
  "total": 1, "page": 1, "limit": 50
}
```

قيمة `size` واحدة من: `1-10` و`11-50` و`51-200` و`201-500` و`501-1000` و`1000+`.

## الإنشاء (أو التحديث بالنطاق)

```
POST /api/v1/crm/companies
{ "name": "Acme Trading", "website": "acme.com", "industry": "Retail", "size": "51-200", "upsert": true }
```

`201 { "company": … }` عند الإنشاء، و`200 { "company": …, "updated": true }` عند تحديث شركة موجودة بالنطاق نفسه.

## القراءة والتعديل والحذف

```
GET    /api/v1/crm/companies/{id}
PATCH  /api/v1/crm/companies/{id}
DELETE /api/v1/crm/companies/{id}
```

يضيف `GET` أشخاص الشركة وملخّصاتها:

```json
{
  "company": { "id": "3f0c…", "name": "Acme Trading", … },
  "contacts": [{ "id": "b6d8…", "name": "Sara", "phone": "966500000000", "email": "sara@acme.com", "role": "Purchasing manager" }],
  "rollups": { "contacts": 4, "open_deals": 2, "open_deals_value": 12000, "won_deals": 1, "won_value": 8000,
               "orders": 9, "orders_value": 5400.5, "open_tickets": 1, "tickets": 3, "deal_currency": "SAR",
               "open_totals": [{ "currency": "SAR", "amount": 12000 }], "won_totals": [{ "currency": "SAR", "amount": 8000 }],
               "orders_totals": [{ "currency": "SAR", "amount": 5400.5 }] }
}
```

تحتوي `open_totals` و`won_totals` و`orders_totals` على مبلغ لكل عملة. استخدمها إذا كنت تتعامل بأكثر من عملة، لأن `open_deals_value` و`won_value` و`orders_value` تجمع كل المبالغ كما هي.

حذف الشركة يُبقي جهات الاتصال والصفقات ويلغي ربطها فقط.

## أشخاص الشركة

```
POST   /api/v1/crm/companies/{id}/contacts   { "contact_ids": ["b6d8…"], "role": "Purchasing manager" }
DELETE /api/v1/crm/companies/{id}/contacts?contact_id=b6d8…
```

تنتمي جهة الاتصال إلى شركة واحدة: إضافتها إلى شركة أخرى تنقلها إليها.

## الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| 400 | `invalid_name` و`invalid_domain` و`invalid_size` و`invalid_website` | حقل غير صالح |
| 403 | `plan_feature` / `plan_limit` | غير متاح في الباقة / تم بلوغ حد الشركات (ومع `upsert` تُحدَّث الشركة الموجودة كالمعتاد) |
| 404 | `not_found` | لا توجد هذه الشركة في الحساب |
| 409 | `duplicate_domain` | شركة أخرى تستخدم هذا النطاق (`existing.id`) |
