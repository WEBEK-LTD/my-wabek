---
title: "قوالب القطاعات"
description: "GET/POST/DELETE /api/v1/templates — عرض قوالب القطاعات ومعاينتها وتطبيقها وإلغاء تثبيتها."
seo_description: "اعرض قوالب القطاعات الجاهزة عبر الـ API، وعاين ما سيضيفه القالب إلى حسابك قبل تطبيقه، ثم طبّقه أو ألغِ تثبيته، كما في لوحة التحكم تمامًا."
section: api
order: 15
slug: api/templates
---

# قوالب القطاعات

```
GET    /api/v1/templates
GET    /api/v1/templates/{id}
POST   /api/v1/templates/{id}
DELETE /api/v1/templates/{id}
```

اعرض الإعدادات الجاهزة لكل قطاع، وعاين بدقة ما سيضيفه أحدها إلى الحساب، ثم طبّقه أو ألغِ تثبيته. السلوك مطابق لصفحة **إدارة العملاء ← قوالب القطاعات** في لوحة التحكم — راجع [الإعداد السريع وقوالب القطاعات](/docs/guides/setup-and-templates).

معرّفات القوالب: `real_estate` و`clinic` و`education` و`restaurant` و`car_dealer` و`gym` و`online_store` و`agency` و`salon`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` (لطلبات POST) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET` | `contacts:read` |
| `POST` / `DELETE` | `contacts:write` |

يستطيع أعضاء الفريق القراءة بجلسة لوحة التحكم، أما التطبيق وإلغاء التثبيت فيتطلبان صاحب الحساب أو مسؤول الفريق. الباقات التي لا تشمل قوالب القطاعات تحصل على `403` `plan_feature`.

## عرض القوالب

`GET /api/v1/templates?lang=ar` (`lang`: `en` أو `ar` أو `fr` أو `tr`)

```json
{
  "templates": [
    {
      "id": "real_estate",
      "name": "العقارات",
      "description": "تابع المشترين والمستأجرين …",
      "counts": { "pipelines": 1, "stages": 6, "fields": 5, "tags": 4, "quick_replies": 3, "message_templates": 2, "automations": 2, "services": 2, "articles": 2 },
      "install": null
    }
  ]
}
```

قيمة `install` تكون `null` إذا لم يُطبَّق القالب من قبل.

## المعاينة

`GET /api/v1/templates/{id}?lang=ar`

لا يُكتب أي شيء. لكل عنصر قيمة `action`:

| `action` | المعنى |
|---|---|
| `create` | سيتم إنشاؤه |
| `installed` | مثبّت مسبقًا بواسطة هذا القالب |
| `adopt` | يوجد عنصر بالاسم نفسه ويبقى كما هو |
| `store` | يُحفظ مع القالب (الوسوم ومسودات قوالب الرسائل، والأتمتة إذا كانت الباقة لا تشملها) |
| `skip` | غير متاح في الباقة (`reason`: `plan_feature`) أو تم بلوغ حد الباقة (`reason`: `plan_limit`)؛ ويذكر `feature` عمود الباقة |

قيمة `kind` واحدة من: `pipeline` و`field` و`lifecycle` و`tag` و`quick_reply` و`message_template` و`automation` و`automation_preset` و`appointment_service` و`kb_article`.

## التطبيق

`POST /api/v1/templates/{id}` مع `{ "lang": "ar" }`

العملية آمنة للتكرار: التطبيق مرة أخرى ينشئ ما ينقص فقط. تُنشأ الأتمتة متوقفة ومقالات المساعدة كمسودات. تتضمن الاستجابة كل عنصر مع `result` (`created` أو `installed` أو `adopted` أو `stored` أو `skipped` أو `failed`) و`summary` بالأعداد.

## إلغاء التثبيت

`DELETE /api/v1/templates/{id}`

يحذف فقط ما أنشأه القالب ولم يُستخدم أو يُعدَّل، ويُبقي كل ما عدا ذلك.

```json
{
  "removed": [{ "kind": "quick_reply", "key": "qualify" }],
  "kept": [{ "kind": "pipeline", "key": "sales", "reason": "in_use" }]
}
```

`reason`: ‏`in_use` (فيه صفقات أو قيم أو مواعيد، أو أتمتة عملت أو مفعّلة)، ‏`changed` (عدّلته)، ‏`existing` (كان موجودًا في الحساب من قبل)، ‏`last_pipeline` (يحتفظ الحساب بمسار واحد على الأقل).

## الأخطاء

| الحالة | `code` | متى |
|---|---|---|
| 401 | — | مفتاح مفقود أو غير صالح |
| 403 | `plan_feature` | الباقة لا تشمل قوالب القطاعات |
| 403 | `member_forbidden` | عضو فريق دون الدور المطلوب |
| 404 | `not_found` | معرّف قالب غير معروف |
| 404 | `not_installed` | إلغاء تثبيت قالب غير مثبّت |
| 503 | `not_migrated` | الميزة غير مهيأة على الخادم بعد |
