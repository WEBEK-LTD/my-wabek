---
title: "الحوكمة: الموافقات والتدقيق"
description: "GET/POST /api/v1/governance/consent و GET /api/v1/governance/audit — سجّل موافقات موقعك واقرأ سجل الموافقات وسجل التدقيق."
section: api
order: 15
slug: api/governance
---

# الحوكمة: الموافقات والتدقيق

```
GET   /api/v1/governance/consent
POST  /api/v1/governance/consent
GET   /api/v1/governance/audit
```

سجّل الموافقة التي يجمعها موقعك أو تطبيقك (خانة الاشتراك، موافقة صفحة الدفع)، واقرأ سجل موافقات العميل دليلًا وفق نظام حماية البيانات الشخصية السعودي وقانون KVKK التركي وقانون حماية البيانات المصري، واقرأ سجل التدقيق من أدواتك. كيف يعمل ذلك في لوحة التحكم: [الحوكمة والخصوصية والأمان](/docs/guides/governance).

> **ملاحظة:** سجل الموافقات متاح في باقات **Starter** و**Pro** و**Business** ‏(`allow_privacy_center`)، وكذلك سجل التدقيق (`allow_audit_log`). الباقات الأخرى تحصل على ‎`403`‎ ‏`plan_feature`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو ‎`Authorization: Bearer <key>`‎) |
| `Content-Type` | ‏`application/json` ‏(POST) |

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| `GET /consent` | `contacts:read` |
| `POST /consent` | `contacts:write` |
| `GET /audit` | `crm:read`، ويجب أن يكون المفتاح قد أنشأه مالك الحساب |

المفاتيح ذات الوصول الكامل تعمل لكل الطلبات. أعضاء الفريق الذين يستخدمون جلسة لوحة التحكم يحتاجون قسم **سجل التدقيق وسجل الموافقات وطلبات البيانات** (عرض لـ ‎`GET`‎ وتعديل لـ ‎`POST`‎).

## تسجيل موافقة

`POST /api/v1/governance/consent`

| الحقل | النوع | |
|---|---|---|
| `phone` | نص | مطلوب. بالصيغة الدولية، أرقام فقط أو مع ‎`+`‎ |
| `status` | `granted` \| `withdrawn` | مطلوب |
| `channel` | `whatsapp` \| `sms` \| `email` \| `web` \| `in_person` \| `phone_call` \| `import` \| `api` | الافتراضي ‎`web`‎ |
| `purpose` | `marketing` \| `service` \| `transactional` \| `profiling` \| `all` | الافتراضي ‎`marketing`‎ |
| `source` | نص (≤ 200) | مكان جمعها، مثل ‎`Checkout page`‎ |
| `text_shown` | نص (≤ 2000) | الصياغة التي وافق عليها العميل بالضبط. الافتراضي: نص الموافقة في الحساب |
| `law` | `sa_pdpl` \| `tr_kvkk` \| `eg_pdpl` \| `gdpr` \| `other` | الافتراضي: أول قانون اختير في لوحة التحكم |
| `evidence` | كائن (≤ 4 كيلوبايت) | أي شيء تريد حفظه معها (معرّف النموذج، رابط الصفحة…) |

```bash
curl -X POST https://waabek.com/api/v1/governance/consent \
  -H "X-API-Key: wbk_..." -H "Content-Type: application/json" \
  -d '{"phone":"966501234567","status":"granted","channel":"web","source":"Checkout page","text_shown":"أوافق على تلقي تحديثات الطلب والعروض عبر واتساب.","law":"sa_pdpl"}'
```

```json
{ "id": "6f1c9a52-0d7e-4a7f-9c41-2b8f0e3d5a10", "opted_out": false }
```

يُربط القيد بجهة الاتصال صاحبة الرقم إن وُجدت. وللغرضين ‎`marketing`‎ و‎`all`‎ يُلغي ‎`withdrawn`‎ اشتراك جهة الاتصال أيضًا (ويُحفظ الرقم الجديد كجهة اتصال غير مشتركة)، ويعيد ‎`granted`‎ اشتراكها إلا إذا ألغى العميل اشتراكه برسالة «إلغاء» أو ضُبط الإلغاء بطريقة أخرى. ويبيّن ‎`opted_out`‎ الحالة بعد ذلك. السجل للإضافة فقط: لتسجيل سحب الموافقة أرسل قيدًا جديدًا بـ ‎`"status": "withdrawn"`‎.

## قراءة سجل الموافقات

`GET /api/v1/governance/consent?phone=966501234567`

| الاستعلام | |
|---|---|
| `phone` | أرقام (تطابق جزئي، 4 على الأقل) |
| `contact_id` | معرّف جهة الاتصال |
| `status` | `granted` \| `withdrawn` |
| `channel` | إحدى القنوات أعلاه |
| `from` و`to` | `YYYY-MM-DD` بالمنطقة الزمنية للحساب |
| `limit` و`offset` | ≤ 200، الافتراضي 50 |

```json
{
  "records": [
    { "id": "…", "contact_id": "…", "phone": "966501234567", "status": "granted", "channel": "web", "purpose": "marketing",
      "source": "Checkout page", "text_shown": "أوافق على …", "law": "sa_pdpl", "created_at": "2026-12-11T09:30:00Z" }
  ],
  "total": 1, "limit": 50, "offset": 0
}
```

الأحدث أولًا. تظهر هنا أيضًا كلمات إلغاء الاشتراك على واتساب ومفتاح إلغاء الاشتراك في لوحة التحكم.

## قراءة سجل التدقيق

`GET /api/v1/governance/audit?entity_type=deal&from=2026-12-01`

| الاستعلام | |
|---|---|
| `entity_type` | `deal`، `pipeline`، `contact`، `task`، `ticket`، `order`، `appointment`، `portal`، `api_key`، `marketplace_app`، `settings`، `permissions`، `team`، `export`، `privacy`، `consent`، `security`، `session`، `backup`، `retention`، `recycle_bin`، `workspace` |
| `action` | `create`، `update`، `delete`، `restore`، `export`، `erase`، `anonymise`، `grant`، `withdraw`، `enable`، `disable`، `revoke`، `login`، `switch`، `invite`، `accept`، `download` |
| `actor_id` | من نفّذ الإجراء (معرّف المستخدم) |
| `entity_id` | سجل واحد |
| `from` و`to` | `YYYY-MM-DD` بالمنطقة الزمنية للحساب |
| `limit` و`offset` | ≤ 200، الافتراضي 50 |

```json
{
  "events": [
    { "id": "…", "created_at": "2026-12-11T10:02:11Z", "actor_id": "…", "actor_label": "sara@example.com", "via": "dashboard",
      "action": "update", "entity_type": "deal", "entity_id": "…", "summary": "stage_id, value",
      "before": { "value": 1200 }, "after": { "value": 1500 } }
  ],
  "total": 1, "limit": 50, "offset": 0
}
```

قيمة ‎`via`‎ هي ‎`dashboard`‎ أو ‎`api`‎ أو ‎`mobile`‎ أو ‎`system`‎ أو ‎`agency`‎. لا تُحفظ كلمات المرور والمفاتيح والرموز في ‎`before`‎ / ‎`after`‎ أبدًا.

## الوصول إلى السجلات وواجهة CRM

عندما يقيّد الحساب ما يراه أعضاء الفريق (CRM ← الوصول إلى السجلات)، تطبّق نقاط CRM ‏— ‎`/api/v1/crm/deals`‎ و‎`/api/v1/crm/tasks`‎ و‎`/api/v1/crm/contacts/{id}`‎ و‎`/api/v1/tickets`‎ — وكل نقطة أخرى تعيد بيانات العملاء أو تغيّرها القاعدة نفسها على **المفاتيح التي أنشأها عضو في الفريق** وعلى جلسات الأعضاء: تعرض وتفتح فقط السجلات التي يحق لذلك العضو رؤيتها، وتجيب السجلات الأخرى ‎`404 not_found`‎. لا تتأثر مفاتيح المالك.

## قائمة عناوين IP

إذا فعّل المالك قائمة عناوين IP للحساب **واختار** *تطبيقها على مفاتيح API أيضًا*، تُرفض الطلبات من العناوين الأخرى بـ ‎`401 Invalid API key`‎.

## الأخطاء

| الحالة | `code` | متى |
|---|---|---|
| 400 | `invalid_phone`، `invalid_status`، `invalid_channel`، `invalid_purpose`، `invalid_law`، `invalid_evidence` | حقل غير صالح |
| 401 | `unauthorized` | مفتاح مفقود أو غير صالح |
| 403 | `permission_denied` | المفتاح لا يملك الصلاحية |
| 403 | `member_forbidden` | دور الفريق، أو مفتاح عضو يقرأ سجل التدقيق |
| 403 | `plan_feature` | الباقة لا تتضمنها |
| 429 | `rate_limited` | ‏100 طلب في الدقيقة لكل مفتاح |
