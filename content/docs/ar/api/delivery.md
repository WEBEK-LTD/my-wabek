---
title: "التوصيل"
description: "GET/POST/PATCH /api/v1/delivery — أنشئ توصيلات لطلباتك، وأسندها للمندوبين، وتابع حالتها وحدّثها."
seo_description: "أرسل طلباتك إلى مندوبيك من نظامك عبر واجهة التوصيل: أنشئ التوصيلات، وأسندها إلى مندوب أو تلقائيًا حسب المنطقة، وتابع حالة كل توصيلة."
section: api
order: 15
slug: api/delivery
---

# التوصيل

```
GET   /api/v1/delivery/couriers
GET   /api/v1/delivery/jobs
POST  /api/v1/delivery/jobs
GET   /api/v1/delivery/jobs/{id}
PATCH /api/v1/delivery/jobs/{id}
```

أرسل طلباتك إلى مندوبيك من نظامك، وأسندها لمندوب (أو تلقائيًا حسب منطقة التوصيل)، وتابع كل توصيل. التوصيلات المنشأة عبر الواجهة تتبع قواعد لوحة التحكم نفسها: يحصل العميل على رسالة «في الطريق» على واتساب مع رابط تتبع مباشر، ويُطلب إثبات التسليم حسب إعدادات التوصيل، وتتبع حالة الطلب حالة التوصيل.

> **ملاحظة:** إدارة التوصيل متاحة في باقتي **Pro** و**Business**. الباقات الأخرى تحصل على `403` `plan_feature`. طريقة إضافة المندوبين: [التوصيل الذاتي](/docs/guides/delivery).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST وPATCH) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` | `crm:read` |
| `POST` / `PATCH` | `crm:write` |

أعضاء الفريق الذين يستدعون الواجهة بجلسة لوحة التحكم يحتاجون قسم **التوصيل** (عرض لـ `GET`، وتعديل للكتابة).

## الحالات

| الحالة | المعنى |
|---|---|
| `unassigned` | بانتظار مندوب |
| `assigned` | في مسار مندوب ولم يُستلم بعد |
| `picked_up` | استلم المندوب الطلب |
| `on_the_way` | في الطريق إلى العميل (وصلته رسالة وقت الوصول) |
| `delivered` | تم التسليم مع الإثبات والمبلغ |
| `failed` | لم يُسلَّم؛ `failure_reason` واحد من `no_answer` و`not_home` و`wrong_address` و`refused` و`rescheduled` و`no_cash` و`damaged` و`other` |
| `cancelled` | ملغى؛ يمكن إنشاء توصيل جديد للطلب |

## قائمة المندوبين

```
GET /api/v1/delivery/couriers
```

```json
{ "couriers": [{ "id": "8f0c…", "name": "Omar", "phone": "201001234567", "vehicle": "Motorbike", "zone_ids": ["2a1b…"], "is_active": true, "last_lat": 30.05, "last_lng": 31.24, "last_seen_at": "2026-12-11T10:12:00.000Z" }] }
```

## توصيلات يوم معيّن

```
GET /api/v1/delivery/jobs?date=2026-12-11&status=on_the_way,delivered&courier_id=8f0c…
```

`date` يوم في المنطقة الزمنية للتوصيل (الافتراضي اليوم). `status` و`courier_id` اختياريان. كل توصيل يحتوي على بيانات العميل والعنوان و`cod_amount` (المبلغ الذي يحصّله المندوب) و`eta_at` وروابط `navigate` و`call` و`whatsapp` و`track`. ويصبح `route_date` هو اليوم عندما تُستلم محطة من يوم سابق أو تُسلَّم أو يتعذر تسليمها.

## إنشاء توصيلات

```
POST /api/v1/delivery/jobs
```

```json
{ "orders": [{ "kind": "commerce", "id": "5e6f…" }, { "kind": "cod", "id": "7a8b…" }], "courier_id": "auto", "route_date": "2026-12-11" }
```

| الحقل | |
|---|---|
| `orders` | حتى 100 طلب. `kind` إما `commerce` (طلبات المتجر) أو `cod` (طلبات تأكيد الدفع عند الاستلام) |
| `courier_id` | معرّف مندوب، أو `"auto"` (حسب منطقة التوصيل، الأقل انشغالًا) أو بدون (دون إسناد). وأي قيمة أخرى تُرفض: `400` برمز `courier_not_found` |
| `route_date` | يوم اختياري، الافتراضي اليوم |
| `notes` | ملاحظة اختيارية للمندوب |

يجب أن يكون الطلب مؤكدًا أو مدفوعًا (طلبات الدفع عند الاستلام: مؤكدة). الطلب الذي لديه توصيل مفتوح يتم تخطيه.

`201 Created` ← `{ "created": [...], "skipped": [{ "kind": "commerce", "id": "…", "code": "already_out" }] }`

## توصيل واحد

```
GET /api/v1/delivery/jobs/{id}
```

التوصيل مع `events` (السجل) و`photo_url` (رابط مؤقت لصورة الإثبات إن وُجدت).

## تحديث توصيل

```
PATCH /api/v1/delivery/jobs/{id}
```

```json
{ "status": "failed", "reason": "no_answer", "note": "Called twice", "notify": true }
```

أو `{ "courier_id": "8f0c…", "route_date": "2026-12-12" }` لنقله (`null` لإلغاء الإسناد). و`route_date` وحده يغيّر اليوم ويُبقي المندوب. والقيمة الخاطئة لا تغيّر شيئًا.

حالة `delivered` تُرفض بـ `409` `proof_missing` (مع `missing`) حتى يُسجَّل الإثبات المطلوب والمبلغ، ويضيفها المندوب من رابطه أو من التطبيق. `notify: false` يمنع رسالة واتساب للعميل.

## الأخطاء

| الحالة | `code` |
|---|---|
| 400 | `invalid_fields` و`invalid_status` و`reason_required` |
| 403 | `plan_feature` |
| 404 | `not_found` و`courier_not_found` |
| 409 | `invalid_transition` و`proof_missing` و`conflict` و`final` |
| 503 | `not_migrated` |
