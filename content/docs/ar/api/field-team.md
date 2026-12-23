---
title: "الفريق الميداني"
description: "الزيارات ونقاط الخريطة ولوحات متصدري التحديات ونتائج بطاقات العمل والاستعلام عن أرقام الضمان التسلسلية — /api/v1/field/*."
section: api
order: 32
slug: api/field-team
---

# واجهة API للفريق الميداني

```
GET   /api/v1/field/visits
POST  /api/v1/field/visits
GET   /api/v1/field/visits/{id}
PATCH /api/v1/field/visits/{id}
POST  /api/v1/field/locations
GET   /api/v1/field/challenges
GET   /api/v1/field/challenges/{id}
GET   /api/v1/field/cards
GET   /api/v1/field/warranty-serials
```

يحتاج كل مسار إلى الميزة المقابلة في الباقة: **خريطة العملاء والزيارات** (الزيارات والمواقع)، أو **تحديات الفريق**، أو **بطاقات العمل**، أو **ملصقات الضمان**. يحتاج المفتاح إلى `crm:read` لطلبات `GET` و`crm:write` لطلبات `POST` / `PATCH` (المفاتيح كاملة الصلاحية مقبولة).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (POST / PATCH) |

## الزيارات

### القائمة

| المعامل | النوع | الوصف |
|---|---|---|
| `date` | `YYYY-MM-DD` | اليوم المخطط |
| `rep_id` | UUID | المندوب (معرّف مستخدم عضو الفريق) |
| `contact_id` | UUID | زيارات عميل واحد |
| `status` | نص | `planned` أو `in_progress` أو `done` أو `skipped` أو `cancelled` |
| `limit` | عدد | من `1` إلى `500`، الافتراضي `100` |

### تخطيط الزيارات

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `contact_ids` | UUID[] | نعم* | حتى 200 عميل (*أو `contact_id`) |
| `planned_date` | `YYYY-MM-DD` | نعم | يوم الزيارة |
| `rep_id` | UUID | لا | الافتراضي: مالك الحساب |
| `purpose` | نص | لا | حتى 200 حرف |

يُتجاوز العميل الذي لديه زيارة مفتوحة مع المندوب نفسه في ذلك اليوم. الاستجابة `201`: ‏`{ "visits": [...], "created": 3 }`.

### تحديث زيارة

`PATCH /api/v1/field/visits/{id}` مع أي من: `status`، و`outcome` (`order` أو `follow_up` أو `no_answer` أو `not_interested` أو `other`)، و`notes`، و`planned_date`، و`route_position`، و`rep_id`، و`checkin_at`، و`checkin_lat`، و`checkin_lng`، و`checkin_accuracy_m`، و`checkout_at`، و`checkout_lat`، و`checkout_lng`.

أرسل `base_version` (قيمة `version` التي قرأتها) لرفض التحديث إذا غيّر أحدٌ الزيارة في الأثناء (`409 version_conflict`). تسجيل الحضور يجعل الحالة `in_progress`، وتسجيل الانصراف يجعلها `done`. يمكن إعادة فتح زيارة منتهية بإرسال `status` بقيمة `planned` أو `in_progress` بمفتاح المالك أو أحد المديرين.

## نقاط الخريطة

`POST /api/v1/field/locations`

```json
{ "contact_id": "6c0e…", "lat": 24.7136, "lng": 46.6753 }
```

أو بعنوان يُبحث عنه في الخلفية (`202` مع `"status": "pending"`):

```json
{ "contact_id": "6c0e…", "address": "طريق الملك فهد، العليا، الرياض" }
```

إذا كان للعميل موقع بالفعل فإنه يبقى حتى يُعثر على العنوان الجديد، والموقع المحدَّد يدويًا لا يستبدله عنوان. يجب أن تكون الإحداثيات نقطة صحيحة (`400 invalid_point`).

## التحديات

`GET /api/v1/field/challenges?status=active` يعرض التحديات مع `phase` (`upcoming` أو `live` أو `ended`).

`GET /api/v1/field/challenges/{id}` يعيد التحدي ولوحة المتصدرين:

```json
{
  "challenge": { "id": "…", "name": "سباق مارس", "metric": "deals_won", "mode": "individual", "phase": "live", "prizes": [{ "rank": 1, "text": "عشاء لشخصين" }] },
  "leaderboard": [
    { "key": "…", "member_id": "…", "name": "سارة", "score": 7, "samples": 7, "qualified": true, "rank": 1, "target_hit": false, "progress": 0.7 }
  ],
  "computed_at": "2026-12-11T09:30:00.000Z"
}
```

تكون `rank` بقيمة `null` للأعضاء الذين ليست لديهم بيانات كافية (سرعة الرد تحتاج 5 ردود، ورضا العملاء 3 إجابات).

## بطاقات العمل

`GET /api/v1/field/cards?days=30` يعيد `url` لكل بطاقة و`stats`: ‏`views` و`saves` (تنزيلات vCard) و`whatsapp` و`calls` و`emails` و`leads` (عملاء جاءت أول رسالة منهم عبر البطاقة) و`leads_period`.

## أرقام الضمان التسلسلية

`GET /api/v1/field/warranty-serials?serial=AB-XXXXXXXX-C` يعيد `status` للرقم (`unused` أو `registered` أو `void`) وعدد مرات المسح والدفعة وصفحة التسجيل. الرقم غير المعروف يعيد `404 serial_unknown`.

## الأخطاء

| الحالة | `code` | المعنى |
|---|---|---|
| 400 | `invalid_*` | حقل ناقص أو خاطئ (يذكره `field`) |
| 401 | — | مفتاح API مفقود أو غير صالح |
| 403 | `plan_feature` / `plan_limit` | الميزة غير مشمولة في باقتك أو بلغت الحد |
| 403 | `member_forbidden` / `not_your_visit` | لا يُسمح لعضو الفريق بهذا |
| 404 | `not_found` | معرّف غير معروف |
| 409 | `version_conflict` | تغيّرت الزيارة منذ `base_version` |
| 429 | — | تجاوز حد الطلبات (100 طلب في الدقيقة لكل مفتاح) |
