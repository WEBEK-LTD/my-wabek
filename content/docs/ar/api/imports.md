---
title: "الاستيراد ونقل البيانات"
description: "GET /api/v1/imports و POST /api/v1/imports/{id}/rollback و GET /api/v1/migration/projects — تابع دفعات استيراد جهات الاتصال وتراجع عن إحداها واقرأ حالة مشروع نقل البيانات."
seo_description: "تابع دفعات استيراد جهات الاتصال عبر الـ API، وتراجع عن دفعة عند الحاجة، واقرأ حالة مشروع نقل البيانات الذي ينفّذه فريق WABEK لك."
section: api
order: 15
slug: api/imports
---

# الاستيراد ونقل البيانات

```
GET  /api/v1/imports
POST /api/v1/imports/{id}/rollback
GET  /api/v1/migration/projects
```

يتم الاستيراد من لوحة التحكم (**CRM ← استيراد جهات الاتصال**) أو من فريق WABEK أثناء مشروع النقل. تتيح هذه النقاط لأنظمتك متابعتها. راجع [انقل بياناتك إلى WABEK](/docs/guides/migration).

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET /imports` | `contacts:read` |
| `POST /imports/{id}/rollback` | `contacts:write` |
| `GET /migration/projects` | `crm:read` |

أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم يحتاجون إلى قسم **جهات الاتصال** (الاستيراد) أو قسم **مشاريع نقل البيانات** (المشاريع).

## عرض دفعات الاستيراد

`GET /api/v1/imports?limit=20` (من 1 إلى 100، الأحدث أولًا)

```json
{
  "data": [
    {
      "id": "3f0c…", "source": "pipedrive", "file_name": "Pipedrive", "status": "done", "total_rows": 1840,
      "created": 1702, "updated": 96, "skipped": 42, "invalid": 0, "notes": 0,
      "project_id": null, "created_at": "2026-12-10T09:12:44Z", "finished_at": "2026-12-10T09:13:05Z",
      "rolled_back_at": null, "can_rollback": true
    }
  ]
}
```

قيم `source`: ‏`csv` و`xlsx` و`hubspot` و`zoho_crm` و`pipedrive` و`salesforce` و`bitrix24` و`kommo` و`zoho_bigin` و`google_contacts` و`vcard` و`whatsapp_chat`. وقيم `status`: ‏`running` أو `done` أو `failed` أو `rolled_back`.

## التراجع عن دفعة

`POST /api/v1/imports/{id}/rollback`

تُحذف جهات الاتصال التي أنشأتها الدفعة، وتعود الجهات التي غيّرتها إلى اسمها وبريدها ووسومها وحقولها السابقة، وتُزال الملاحظات التي أضافتها. الجهات التي استُخدمت أو عُدّلت بعد الاستيراد (رسائل، ملاحظات، مهام، صفقات، طلبات، ملفات…) تبقى (`kept`). متاح خلال 30 يومًا من الاستيراد، وكذلك للاستيراد الذي فشل في منتصفه: يُسترجع ما حُفظ منه.

```json
{ "data": { "deleted": 1702, "restored": 96, "notes": 0, "kept": 3, "done": true, "bin_days": 30 } }
```

تكون `done` بقيمة `false` عندما تحتاج دفعة كبيرة جدًا إلى طلب آخر: أعد إرسال الطلب نفسه حتى تصبح `true`. و`bin_days` هو عدد الأيام التي يمكن خلالها استعادة الجهات المحذوفة من سلة المحذوفات، أو `null` إذا كانت الباقة لا تشمل النسخ الاحتياطي.

| الحالة | `code` | المعنى |
|---|---|---|
| 404 | `not_found` | لا توجد هذه الدفعة في الحساب |
| 409 | `rollback_already` | تم التراجع عنها من قبل |
| 409 | `rollback_expired` | أقدم من 30 يومًا |
| 409 | `rollback_not_finished` | ما زال الاستيراد يعمل، أو فشل قبل حفظ أي شيء. ويمكن التراجع عن الاستيراد الذي انقطع بعد دقائق |
| 403 | `plan_feature_required` | الباقة لا تشمل استيراد جهات الاتصال |

## مشاريع نقل البيانات

`GET /api/v1/migration/projects`

```json
{
  "data": [
    {
      "id": "a71e…", "status": "in_progress", "source_crm": "salesforce", "data_size": "10k_50k",
      "record_types": ["contacts", "deals", "notes"], "scheduled_at": "2026-12-14T08:00:00Z",
      "billing": "free_annual", "price": 0, "currency": "USD",
      "checklist": [{ "key": "kickoff_call", "done": true, "done_at": "2026-12-12T10:02:11Z" }],
      "progress": { "done": 4, "total": 8 }, "customer_note": "Deals import tomorrow.",
      "created_at": "2026-12-11T15:20:00Z", "updated_at": "2026-12-13T09:00:00Z", "completed_at": null
    }
  ]
}
```

قيم `status`: ‏`requested` و`scheduled` و`in_progress` و`review` و`done` و`cancelled`. مفاتيح قائمة المهام: ‏`kickoff_call` و`source_access` و`export_received` و`field_mapping` و`dry_run` و`import` و`verify_counts` و`customer_signoff`.
