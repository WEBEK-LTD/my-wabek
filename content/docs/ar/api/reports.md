---
title: "تقارير لأدوات ذكاء الأعمال (BI)"
description: "GET /api/v1/reports — بيانات المبيعات للقراءة فقط بصيغة JSON أو CSV أو OData v4 لـ Looker Studio وPower BI وExcel."
section: api
order: 15
slug: api/reports
---

# تقارير لأدوات ذكاء الأعمال (BI)

```
GET /api/v1/reports
GET /api/v1/reports/{dataset}
GET /api/v1/reports/odata
GET /api/v1/reports/odata/$metadata
GET /api/v1/reports/odata/{dataset}
```

مصادر بيانات للقراءة فقط تنقل بيانات مبيعاتك إلى أدوات ذكاء الأعمال: Looker Studio أو Power BI أو Excel أو سكربتاتك الخاصة. الأرقام هي نفسها التي تراها في **إدارة العملاء ← تقارير المبيعات**: المبالغ بعملة التقارير، والأيام حسب المنطقة الزمنية لحسابك. لمعرفة طريقة حساب الأرقام راجع [التقارير ولوحات المؤشرات والأهداف](/docs/guides/reports).

> **ملاحظة:** مصادر بيانات BI متاحة في باقة **Business**. الباقات الأخرى تحصل على `403` مع `code: "plan_feature"` و`feature: "allow_bi_connectors"`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |

لا يُقبل إلا `GET` (و`HEAD`). لا تضع المفتاح في الرابط: راجع [المصادقة](/docs/api/authentication).

## الصلاحيات

| الطلب | صلاحية المفتاح |
|---|---|
| كل المسارات | `crm:read` (تشملها `crm:write`) |

المفاتيح التي ليس لها قائمة صلاحيات تملك وصولًا كاملًا. أعضاء الفريق الذين يستدعون الواجهة بجلسة لوحة التحكم يحتاجون إلى صلاحية العرض في قسم **تقارير المبيعات ولوحات المؤشرات والأهداف والعمولات**. راجع [أمان مفاتيح API](/docs/security/api-keys).

## حد المعدّل

**60 طلبًا في الدقيقة لكل مفتاح** (و120 في الدقيقة لكل عنوان IP). عند تجاوز الحد تحصل على `429` مع الترويسة `Retry-After`. تُحدِّث أدوات BI بياناتها بضع مرات يوميًا على الأكثر، ويكفي طلب واحد لكل مجموعة بيانات في كل تحديث.

## الفترة

تغطي كل مجموعات البيانات فترة زمنية ما عدا `pipeline`. حدّدها بطريقة **واحدة** مما يلي:

| المعامل | النوع | الوصف |
|---|---|---|
| `preset` | string | `7d`، `30d`، `90d`، `mtd` (هذا الشهر)، `last_month`، `qtd` (هذا الربع)، `ytd` (هذا العام)، `12m` (آخر 12 شهرًا) |
| `from` / `to` | string `YYYY-MM-DD` | أول يوم وآخر يوم (ضمنًا) حسب المنطقة الزمنية للحساب |

- من دون فترة: آخر 30 يومًا حتى اليوم.
- مع `to` وحده: الأيام الثلاثون المنتهية في `to`. ومع `from` وحده: من `from` حتى اليوم.
- التاريخان المعكوسان يُصحَّحان تلقائيًا. الحد الأقصى **731 يومًا**: في النطاق الأطول يبقى `to` ويُقدَّم `from`.
- `preset` له الأولوية على `from` / `to`، وتُتجاهل قيمة `preset` غير المعروفة.

## عرض مجموعات البيانات

```
GET /api/v1/reports
```

`200 OK`

```json
{
  "datasets": [
    {
      "key": "deals",
      "label": "Deals",
      "description": "Every deal created or closed in the period, with its stage, owner, value and value in the report currency.",
      "dated": true,
      "columns": [
        { "name": "id", "type": "string", "label": "Deal ID" },
        { "name": "title", "type": "string", "label": "Title" }
      ]
    }
  ]
}
```

تكون قيمة `dated` هي `false` لمجموعات البيانات التي تتجاهل الفترة. ونوع العمود `type` هو `string` أو `number` أو `date` (`YYYY-MM-DD`) أو `datetime` (ISO 8601) أو `boolean`.

## مجموعات البيانات

### `deals`

كل صفقة **أُنشئت أو أُغلقت** في الفترة.

| العمود | النوع | الوصف |
|---|---|---|
| `id` | string | معرّف الصفقة |
| `title` | string | العنوان |
| `pipeline` | string | اسم مسار البيع |
| `stage` | string | اسم المرحلة |
| `status` | string | `open` أو `won` أو `lost` |
| `value` | number | القيمة بعملة الصفقة |
| `currency` | string | عملة الصفقة |
| `value_report` | number | القيمة بعملة التقارير، وتكون فارغة إذا لم يكن للعملة سعر صرف |
| `probability` | number | احتمال الفوز %: ‏`100` للمربوحة، و`0` للخاسرة، وإلا احتمال الصفقة نفسها أو احتمال مرحلتها |
| `source` | string | مصدر الصفقة كما هو محفوظ فيها بأحرف صغيرة (`manual` إن لم يوجد) |
| `owner` | string | اسم المسؤول |
| `lost_reason` | string | سبب الخسارة |
| `created_at` | datetime | تاريخ الإنشاء |
| `closed_at` | datetime | تاريخ الإغلاق (ربحًا أو خسارة) |
| `expected_close_date` | date | تاريخ الإغلاق المتوقع |

### `revenue_daily`

صف واحد لكل يوم من الفترة.

| العمود | النوع | الوصف |
|---|---|---|
| `date` | date | اليوم (حسب المنطقة الزمنية للحساب) |
| `revenue` | number | قيمة الصفقات المربوحة في ذلك اليوم (بعملة التقارير) |
| `deals_won` | number | الصفقات المربوحة |
| `deals_created` | number | الصفقات المُنشأة |
| `currency` | string | عملة التقارير |

### `pipeline`

الصفقات المفتوحة **الآن** لكل مرحلة، دون اعتبار للفترة.

| العمود | النوع | الوصف |
|---|---|---|
| `pipeline` | string | اسم مسار البيع |
| `stage` | string | اسم المرحلة |
| `position` | number | ترتيب المرحلة في المسار |
| `deals` | number | الصفقات المفتوحة |
| `value` | number | قيمتها |
| `weighted_value` | number | القيمة × احتمال الفوز |
| `currency` | string | عملة التقارير |

### `stage_velocity`

الوقت المستغرق في كل مرحلة، محسوبًا من الصفقات التي غادرت المرحلة خلال الفترة.

| العمود | النوع | الوصف |
|---|---|---|
| `pipeline` | string | اسم مسار البيع |
| `stage` | string | اسم المرحلة |
| `avg_days` | number | متوسط الأيام في المرحلة |
| `median_days` | number | وسيط الأيام |
| `samples` | number | عدد حالات المغادرة المحتسبة |
| `open_now` | number | الصفقات الموجودة في المرحلة الآن |

### `lost_reasons`

الصفقات الخاسرة في الفترة مجمّعة حسب السبب.

| العمود | النوع | الوصف |
|---|---|---|
| `reason` | string | السبب (فارغ = بدون سبب) |
| `deals` | number | الصفقات الخاسرة |
| `value` | number | قيمتها |
| `currency` | string | عملة التقارير |

### `agents`

صف واحد لكل عضو في الفريق.

| العمود | النوع | الوصف |
|---|---|---|
| `member` | string | اسم العضو |
| `messages_sent` | number | الرسائل المرسلة |
| `conversations` | number | المحادثات |
| `avg_response_min` | number | متوسط أول رد بالدقائق (ردود الأشخاص خلال 24 ساعة) |
| `deals_won` | number | الصفقات المربوحة |
| `revenue` | number | الإيرادات المربوحة |
| `csat_pct` | number | نسبة إجابات الاستبيان بأربع أو خمس نجوم % |
| `currency` | string | عملة التقارير |

## جلب مجموعة بيانات

```
GET /api/v1/reports/{dataset}
```

| المعامل | النوع | الوصف |
|---|---|---|
| `preset` / `from` / `to` | string | الفترة (انظر أعلاه) |
| `format` | string | `csv` للحصول على CSV. الافتراضي: JSON |

`200 OK` (JSON)

```json
{
  "dataset": "revenue_daily",
  "range": { "from": "2026-12-01", "to": "2026-12-10" },
  "currency": "SAR",
  "timezone": "Asia/Riyadh",
  "schema": [
    { "name": "date", "label": "Date", "dataType": "STRING", "semantics": { "conceptType": "DIMENSION", "semanticType": "YEAR_MONTH_DAY" } },
    { "name": "revenue", "label": "Revenue", "dataType": "NUMBER", "semantics": { "conceptType": "METRIC" } }
  ],
  "columns": [
    { "name": "date", "type": "date", "label": "Date" },
    { "name": "revenue", "type": "number", "label": "Revenue" }
  ],
  "rows": [
    { "date": "2026-12-01", "revenue": 4200, "deals_won": 3, "deals_created": 7, "currency": "SAR" }
  ]
}
```

(اختُصر `schema` و`columns` هنا، وهما يسردان كل الأعمدة.)

| الحقل | الوصف |
|---|---|
| `range` | الفترة المستخدمة فعليًا |
| `currency` | عملة التقارير |
| `timezone` | المنطقة الزمنية للحساب |
| `schema` | الأعمدة بصيغة حقول Looker Studio (`dataType` بقيمة `STRING` / `NUMBER` / `BOOLEAN`، و`semantics`) |
| `columns` | الأعمدة مع أنواعها |
| `rows` | كائن لكل صف، مفاتيحه أسماء الأعمدة |

مع `format=csv` تكون الاستجابة `text/csv; charset=utf-8`: سطر عناوين بأسماء الأعمدة، ثم سطر لكل صف (UTF-8، مفصولة بفواصل، نهايات أسطر CRLF، وخلية فارغة للقيمة الفارغة). النص الذي يبدأ بـ `=` أو `+` أو `-` أو `@` تُضاف قبله `'` كي لا تنفّذه جداول البيانات كمعادلة.

```csv
date,revenue,deals_won,deals_created,currency
2026-12-01,4200,3,7,SAR
2026-12-02,0,0,2,SAR
```

## OData v4

مجموعات البيانات نفسها كخدمة OData v4، للأدوات التي تقرأ مصادر OData (Power BI وExcel).

| المسار | ما يُرجعه |
|---|---|
| `/api/v1/reports/odata` | مستند الخدمة: قائمة مجموعات الكيانات |
| `/api/v1/reports/odata/$metadata` | ملف CSDL (XML) فيه نوع كيان لكل مجموعة بيانات |
| `/api/v1/reports/odata/{dataset}` | صفوف مجموعة بيانات واحدة |

تحمل كل مجموعة كيانات اسم مجموعة البيانات (`deals`، `revenue_daily`، …) وأعمدتها، ومفتاحًا رقميًا `row` (1، 2، 3 … بالترتيب). الأنواع: `number` ← `Edm.Double`، و`date` ← `Edm.Date`، و`datetime` ← `Edm.DateTimeOffset`، و`string` ← `Edm.String`. وتحمل الاستجابات الترويسة `OData-Version: 4.0`.

| المعامل | النوع | الوصف |
|---|---|---|
| `from` / `to` / `preset` | string | الفترة (انظر أعلاه) |
| `$top` | integer | عدد الصفوف في الصفحة، من `1` إلى `5000`. الافتراضي `5000` |
| `$skip` | integer | عدد الصفوف التي تُتخطّى. الافتراضي `0` |

إذا بقيت صفوف أخرى تتضمن الاستجابة `@odata.nextLink` إلى الصفحة التالية. أما خيارات الاستعلام الأخرى (`$filter`، `$select`، `$orderby`، …) فتُتجاهل: نفّذ التصفية في أداة BI.

```json
{
  "@odata.context": "https://waabek.com/api/v1/reports/odata/$metadata#revenue_daily",
  "value": [
    { "row": 1, "date": "2026-12-01", "revenue": 4200, "deals_won": 3, "deals_created": 7, "currency": "SAR" }
  ],
  "@odata.nextLink": "https://waabek.com/api/v1/reports/odata/revenue_daily?$top=1&$skip=1&from=2026-12-01&to=2026-12-10"
}
```

> **ملاحظة:** يحتفظ `@odata.nextLink` بـ `from` و`to` لكنه لا يحتفظ بـ `preset`. عند التنقل بين صفحات OData حدّد الفترة بـ `from` و`to`.

## الأخطاء

| الحالة | `code` | متى |
|---|---|---|
| `401` | — | `Invalid API key` |
| `403` | `plan_no_api` | باقتك لا تشمل الوصول إلى API |
| `403` | `permission_denied` | المفتاح لا يملك `crm:read` (`required: "crm:read"`) |
| `403` | `member_forbidden` | دور عضو الفريق لا يتيح الوصول إلى التقارير |
| `403` | `plan_feature` | باقتك لا تشمل مصادر بيانات BI (`feature: "allow_bi_connectors"`) |
| `404` | `not_found` | مجموعة بيانات أو مجموعة كيانات غير معروفة |
| `405` | — | طريقة غير `GET` / `HEAD` |
| `429` | `rate_limited` | تجاوز 60 طلبًا في الدقيقة لهذا المفتاح (انظر `Retry-After`) |
| `503` | `not_migrated` | لم تُجهَّز التقارير على الخادم بعد؛ حاول لاحقًا |

في مسارات OData يكون خطأ `404` بالشكل `{ "error": { "code": "not_found", "message": "Unknown entity set" } }`. راجع أيضًا [الأخطاء ورموزها](/docs/api/errors) و[حدود المعدّل](/docs/api/rate-limits).

## أمثلة

```bash
# Datasets and their columns
curl "https://waabek.com/api/v1/reports" \
  -H "X-API-Key: $WABEK_API_KEY"

# Deals of the last 90 days as JSON
curl "https://waabek.com/api/v1/reports/deals?preset=90d" \
  -H "X-API-Key: $WABEK_API_KEY"

# Revenue per day for a custom period as CSV
curl "https://waabek.com/api/v1/reports/revenue_daily?from=2026-01-01&to=2026-11-30&format=csv" \
  -H "X-API-Key: $WABEK_API_KEY" -o revenue_daily.csv

# OData: first page of 1000 deals (single quotes keep $top and $skip literal)
curl 'https://waabek.com/api/v1/reports/odata/deals?from=2026-01-01&to=2026-11-30&$top=1000&$skip=0' \
  -H "X-API-Key: $WABEK_API_KEY"
```

```javascript
// Read every page of an OData entity set
const headers = { "X-API-Key": process.env.WABEK_API_KEY };
let url = "https://waabek.com/api/v1/reports/odata/deals?from=2026-01-01&to=2026-11-30";
const rows = [];
while (url) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const page = await res.json();
  rows.push(...page.value);
  url = page["@odata.nextLink"] || null;
}
console.log(rows.length, "deals");
```

```python
import os
import requests

resp = requests.get(
    "https://waabek.com/api/v1/reports/agents",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    params={"preset": "mtd"},
    timeout=60,
)
resp.raise_for_status()
for row in resp.json()["rows"]:
    print(row["member"], row["deals_won"], row["revenue"])
```

## الربط مع Looker Studio

يقرأ Looker Studio البيانات الخارجية عبر **الموصّلات المجتمعية (Community Connectors)** المكتوبة بـ Google Apps Script. لا ينشر WABEK موصّلًا جاهزًا: الكود أدناه **قالب تنشره بنفسك** في حساب Google الخاص بك.

1. افتح [script.google.com](https://script.google.com) وأنشئ مشروعًا والصق الكود.
2. من إعدادات المشروع أظهر ملف البيان `appsscript.json` وأضف إليه قسم `dataStudio` (الاسم والشركة والوصف) كما يشرح دليل Google للموصّلات المجتمعية.
3. اختر **Deploy ← New deployment ← Add-on / Looker Studio connector**، ثم افتح رابط النشر في Looker Studio.
4. أدخل مفتاح API من WABEK بصلاحية `crm:read` واختر مجموعة البيانات.

تتضمن استجابة JSON الحقل `schema` بصيغة Looker Studio جاهزًا، فتستطيع الدالة `getSchema` تمريره كما هو. ويتوقع Looker Studio التواريخ بصيغة `YYYYMMDD` والتواريخ مع الوقت بصيغة `YYYYMMDDHHMMSS`، لذلك تحوّلها الدالة `getData`.

```javascript
// Template: WABEK reports Community Connector for Looker Studio (deploy it yourself)
var cc = DataStudioApp.createCommunityConnector();
var BASE = 'https://waabek.com/api/v1/reports/';
var DATASETS = ['deals', 'revenue_daily', 'pipeline', 'stage_velocity', 'lost_reasons', 'agents'];

function getAuthType() {
  return cc.newAuthTypeResponse().setAuthType(cc.AuthType.KEY).build();
}
function setCredentials(request) {
  PropertiesService.getUserProperties().setProperty('wabek.key', request.key);
  return { errorCode: 'NONE' };
}
function isAuthValid() {
  return !!PropertiesService.getUserProperties().getProperty('wabek.key');
}
function resetAuth() {
  PropertiesService.getUserProperties().deleteProperty('wabek.key');
}

function getConfig() {
  var config = cc.getConfig();
  var select = config.newSelectSingle().setId('dataset').setName('Dataset');
  DATASETS.forEach(function (d) { select.addOption(config.newOptionBuilder().setLabel(d).setValue(d)); });
  config.setDateRangeRequired(true);
  return config.build();
}

function fetchDataset(request) {
  var dataset = request.configParams.dataset || 'deals';
  var url = BASE + dataset;
  if (request.dateRange) url += '?from=' + request.dateRange.startDate + '&to=' + request.dateRange.endDate;
  var res = UrlFetchApp.fetch(url, {
    headers: { 'X-API-Key': PropertiesService.getUserProperties().getProperty('wabek.key') },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    cc.newUserError().setText('WABEK returned HTTP ' + res.getResponseCode()).throwException();
  }
  return JSON.parse(res.getContentText());
}

function getSchema(request) {
  return { schema: fetchDataset(request).schema };
}

function getData(request) {
  var data = fetchDataset(request);
  var names = request.fields.map(function (f) { return f.name; });
  var fields = data.schema.filter(function (f) { return names.indexOf(f.name) >= 0; });
  var types = {};
  data.columns.forEach(function (c) { types[c.name] = c.type; });
  var rows = data.rows.map(function (r) {
    return {
      values: fields.map(function (f) {
        var v = r[f.name];
        if (v === null || v === undefined) return f.dataType === 'NUMBER' ? null : '';
        if (types[f.name] === 'date') return String(v).replace(/-/g, '');
        if (types[f.name] === 'datetime') return String(v).slice(0, 19).replace(/[^0-9]/g, '');
        return v;
      }),
    };
  });
  return { schema: fields, rows: rows };
}
```

يُرسَل نطاق تاريخ التقرير في `from` / `to`، والتواريخ مع الوقت بتوقيت UTC.

> **تحذير:** **لا تستطيع** الدالة `IMPORTDATA` في Google Sheets قراءة هذه المصادر لأنها لا ترسل الترويسة `X-API-Key`. ولا تضع المفتاح في الرابط بديلًا عن ذلك، فسيراه كل من يستطيع فتح الجدول. في Google Sheets استخدم دالة Apps Script مع `UrlFetchApp` كما في القالب أعلاه.

## الربط مع Power BI

### مصدر ويب (JSON أو CSV)

1. **Get Data ← Web ← Advanced**.
2. **URL parts:** ‏`https://waabek.com/api/v1/reports/deals?preset=12m&format=csv` (أو دون `format=csv` للحصول على JSON، ثم وسّع `rows`).
3. **HTTP request header parameters:** ‏`X-API-Key` مع مفتاحك.
4. عند طلب بيانات الاعتماد اختر **Anonymous** (فالمفتاح موجود في الترويسة).

والطريقة نفسها في المحرر المتقدم (Power Query M):

```
let
    Source = Csv.Document(
        Web.Contents("https://waabek.com/api/v1/reports/deals",
            [Query = [preset = "12m", format = "csv"], Headers = [#"X-API-Key" = "YOUR_API_KEY"]]),
        [Delimiter = ",", Encoding = 65001, QuoteStyle = QuoteStyle.Csv]),
    Table = Table.PromoteHeaders(Source, [PromoteAllScalars = true])
in
    Table
```

### مصدر OData

لا تتيح نافذة **OData feed** إضافة ترويسة مخصصة، لذا افتح المصدر من المحرر المتقدم مع الخيار `Headers`:

```
let
    Source = OData.Feed(
        "https://waabek.com/api/v1/reports/odata",
        null,
        [Headers = [#"X-API-Key" = "YOUR_API_KEY"], Implementation = "2.0"]),
    Deals = Source{[Name = "deals", Signature = "table"]}[Data]
in
    Deals
```

يتبع Power BI الرابط `@odata.nextLink` لتحميل كل الصفحات. من دون تواريخ تغطي مجموعات الكيانات آخر 30 يومًا؛ ولفترة أخرى وجّه `OData.Feed` إلى رابط مجموعة كيانات مع `from` و`to`، مثل `https://waabek.com/api/v1/reports/odata/deals?from=2026-01-01&to=2026-12-31`.

### Excel

**Data ← Get Data ← From Other Sources ← From Web ← Advanced** بالرابط نفسه والترويسة `X-API-Key`. ويعمل كود Power Query أعلاه في Excel أيضًا.

> **تحذير:** يُحفظ المفتاح داخل ملف Power BI أو Excel. استخدم مفتاحًا مسمّى مستقلًا بصلاحية `crm:read` فقط، وألغِه إذا شاركت الملف خارج فريقك.
