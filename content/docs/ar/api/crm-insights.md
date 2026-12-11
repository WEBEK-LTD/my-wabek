---
title: "المبيعات: تحليلات العملاء"
description: "‎/api/v1/crm/insights — خطر فقد كل عميل مع أسبابه، وشريحة RFM والقيمة الدائمة لكل عميل، وتوقّع إيرادات الشهر القادم مع نطاقه."
section: api
order: 17
slug: api/crm-insights
---

# المبيعات: تحليلات العملاء

تُحسب تحليلات العملاء كل ليلة (وعند الضغط على **تحديث الآن** في **المبيعات ← تحليلات العملاء**) من طلباتك — طلبات المتجر وطلبات الدفع عند الاستلام وطلبات المتاجر المرتبطة — والمحادثات وتذاكر الدعم واستبيانات الرضا. كل رقم مشروح: لا يوجد صندوق أسود.

- المصادقة: مفتاح API في الترويسة `X-API-Key` (أو `Authorization: Bearer <key>`)؛ الصلاحية `crm:read`.
- الباقة: **Pro** أو **Business** (‏`allow_churn_forecast` لخطر الفقد والتوقّع، و`allow_rfm` للشرائح والقيمة).

## العملاء

```
GET /api/v1/crm/insights/customers?contact_id=b6d8…
GET /api/v1/crm/insights/customers?segment=at_risk&level=high&sort=risk&page=1&limit=50
```

```json
{
  "customers": [{
    "contact_id": "b6d8…", "phone": "966500000000",
    "rfm_segment": "cant_lose", "r": 2, "f": 5, "m": 5,
    "orders": 14, "revenue": 4820, "clv_historical": 4820, "clv_predicted": 1310.4,
    "churn_risk": 72, "churn_level": "high",
    "churn_drivers": [
      { "key": "very_overdue", "points": 40, "value": 96 },
      { "key": "open_tickets", "points": 8, "value": 1 },
      { "key": "happy_customer", "points": -10, "value": 5 }
    ],
    "computed_at": "2026-12-11T02:00:00.000Z"
  }],
  "total": 1, "page": 1, "limit": 50
}
```

### شرائح RFM

تُعطى حداثة الشراء وتكراره والمبلغ المنفق درجة من 1 إلى 5 مقارنة ببقية عملائك، ثم تُحوّل إلى: `champions` و`loyal` و`potential_loyalists` و`new_customers` و`promising` و`need_attention` و`about_to_sleep` و`at_risk` و`cant_lose` و`hibernating` و`lost`. تُحفظ الشريحة أيضًا على جهة الاتصال، فيمكن للشرائح المحفوظة (وجماهير الحملات) استخدام الشرط *شريحة RFM هي …* أو *خطر الفقد لا يقل عن …*.

### القيمة الدائمة

‏`clv_historical` هو ما أنفقه العميل حتى الآن. ‏`clv_predicted` هو الإنفاق المتوقّع خلال 12 شهرًا = متوسط الطلب × عدد الطلبات سنويًا (من إيقاع العميل نفسه) × (1 − خطر الفقد / 100).

### أسباب خطر الفقد

الخطر = 10 + نقاط كل سبب، من 0 إلى 100 (مرتفع ≥ 60، متوسط ≥ 35).

| `key` | النقاط | `value` |
|---|---|---|
| `overdue` / `very_overdue` | ‎+20 / ‎+40 | أيام منذ آخر طلب (أبطأ من 1.5× / 3× الفاصل المعتاد) |
| `single_old_order` | ‎+15 | أيام منذ الطلب الوحيد (أقدم من 90 يومًا) |
| `fewer_orders` | ‎+15 | طلبات آخر 90 يومًا (أقل من نصف الأيام الـ90 السابقة) |
| `replies_dropped` | ‎+10 | رسائل آخر 30 يومًا (أقل من نصف المعدل المعتاد) |
| `gone_quiet` | ‎+10 | أيام بلا رسائل (أكثر من 60) |
| `open_tickets` | ‎+8 لكل تذكرة، حتى ‎+16 | التذاكر غير المحلولة |
| `sla_breached` | ‎+6 | تذاكر تجاوزت موعدها |
| `low_satisfaction` / `happy_customer` | ‎+15 / ‎−10 | آخر تقييم CSAT ‏(1–5) أو NPS ‏(0–10) |
| `recent_order` | ‎−10 | أيام منذ آخر طلب (ضمن الفاصل المعتاد) |
| `active_chat` | ‎−5 | راسل خلال آخر 7 أيام |

## توقّع الإيرادات

```
GET /api/v1/crm/insights/forecast
```

```json
{
  "computed_at": "2026-12-11T02:00:00.000Z", "currency": "SAR",
  "forecast": {
    "month": "2027-01-01", "total": 2040, "low": 1712.6, "high": 2367.4,
    "parts": { "run_rate": 1000, "pipeline": 1000, "recurring": 40 },
    "counts": { "months": 6, "deals": 2, "undated_deals": 1, "subscriptions": 1, "renewals": 1 },
    "trend": 0,
    "drivers": [{ "key": "run_rate", "value": 1000 }, { "key": "pipeline", "value": 1000 }, { "key": "recurring", "value": 40 }, { "key": "undated_deals", "value": 1 }]
  },
  "churn": { "low": 120, "medium": 31, "high": 9 },
  "segments": { "champions": { "count": 14, "revenue": 9100, "clv": 7300 } }
}
```

- `run_rate`: متوسط آخر 3 أشهر كاملة من الطلبات غير الاشتراكية.
- `pipeline`: الصفقات المفتوحة (بالعملة الأساسية للحساب) المتوقّع إغلاقها قبل نهاية الشهر، كلٌّ حسب احتمال الفوز؛ الصفقات بلا تاريخ إغلاق تُذكر في `undated_deals` ولا تُحتسب.
- `recurring`: الاشتراكات النشطة المستحقة في الشهر × سعرها الحالي.
- `low` / `high`: نطاق 80٪ من تفاوت الأشهر السابقة وعدم يقين الصفقات.

يُعاد `404 not_computed` حتى تُحسب التحليلات مرة واحدة.
