---
title: "Reports for BI tools"
description: "GET /api/v1/reports — read-only sales datasets as JSON, CSV or OData v4 for Looker Studio, Power BI and Excel."
section: api
order: 15
slug: api/reports
---

# Reports for BI tools

```
GET /api/v1/reports
GET /api/v1/reports/{dataset}
GET /api/v1/reports/odata
GET /api/v1/reports/odata/$metadata
GET /api/v1/reports/odata/{dataset}
```

Read-only feeds of your sales data for business intelligence tools: Looker Studio, Power BI, Excel or your own scripts. The figures are the same as in **CRM → Sales reports**: amounts in your report currency, days in your account time zone. How the figures are computed: [Reports, dashboards and goals](/docs/guides/reports).

> **Note:** BI feeds are available on the **Business** plan. Other plans get `403` with `code: "plan_feature"` and `feature: "allow_bi_connectors"`.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |

Only `GET` (and `HEAD`) is accepted. Do not put the key in the URL: see [Authentication](/docs/api/authentication).

## Permissions

| Request | Key permission |
|---|---|
| Every endpoint | `crm:read` (`crm:write` includes it) |

Keys without a permission list have full access. Team members calling with their dashboard session need view access to the section **Sales reports, dashboards, goals and commissions**. See [API key security](/docs/security/api-keys).

## Rate limit

**60 requests per minute per key** (and 120 per minute per IP address). Over the limit you get `429` with a `Retry-After` header. BI tools refresh a few times a day at most; one request per dataset per refresh is enough.

## Period

Every dataset except `pipeline` covers a period. Choose it with **one** of:

| Parameter | Type | Description |
|---|---|---|
| `preset` | string | `7d`, `30d`, `90d`, `mtd` (this month), `last_month`, `qtd` (this quarter), `ytd` (this year), `12m` (last 12 months) |
| `from` / `to` | string `YYYY-MM-DD` | First and last day, inclusive, in the account time zone |

- Without a period: the last 30 days, ending today.
- With only `to`: the 30 days ending on `to`. With only `from`: from `from` to today.
- Swapped dates are swapped back. At most **731 days**: a longer range keeps `to` and moves `from` forward.
- `preset` wins over `from` / `to`. An unknown `preset` is ignored.

## List datasets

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

`dated` is `false` for datasets that ignore the period. Column `type` is `string`, `number`, `date` (`YYYY-MM-DD`), `datetime` (ISO 8601) or `boolean`.

## Datasets

### `deals`

Every deal **created or closed** in the period.

| Column | Type | Description |
|---|---|---|
| `id` | string | Deal ID |
| `title` | string | Title |
| `pipeline` | string | Pipeline name |
| `stage` | string | Stage name |
| `status` | string | `open`, `won` or `lost` |
| `value` | number | Value in the deal's currency |
| `currency` | string | The deal's currency |
| `value_report` | number | Value in the report currency; empty when the currency has no exchange rate |
| `probability` | number | Win probability %: `100` won, `0` lost, else the deal's own or its stage's |
| `source` | string | Deal source as stored on the deal, lowercase (`manual` when none) |
| `owner` | string | Owner's name |
| `lost_reason` | string | Lost reason |
| `created_at` | datetime | Created |
| `closed_at` | datetime | Closed (won or lost) |
| `expected_close_date` | date | Expected close |

### `revenue_daily`

One row per day of the period.

| Column | Type | Description |
|---|---|---|
| `date` | date | Day (account time zone) |
| `revenue` | number | Value of deals won that day (report currency) |
| `deals_won` | number | Deals won |
| `deals_created` | number | Deals created |
| `currency` | string | Report currency |

### `pipeline`

Open deals **now**, per stage. Ignores the period.

| Column | Type | Description |
|---|---|---|
| `pipeline` | string | Pipeline name |
| `stage` | string | Stage name |
| `position` | number | Stage position in the pipeline |
| `deals` | number | Open deals |
| `value` | number | Their value |
| `weighted_value` | number | Value × win probability |
| `currency` | string | Report currency |

### `stage_velocity`

Time spent in each stage, from deals that left the stage during the period.

| Column | Type | Description |
|---|---|---|
| `pipeline` | string | Pipeline name |
| `stage` | string | Stage name |
| `avg_days` | number | Average days in the stage |
| `median_days` | number | Median days |
| `samples` | number | Stage exits counted |
| `open_now` | number | Deals in the stage now |

### `lost_reasons`

Deals lost in the period, grouped by reason.

| Column | Type | Description |
|---|---|---|
| `reason` | string | Reason (empty = no reason given) |
| `deals` | number | Deals lost |
| `value` | number | Their value |
| `currency` | string | Report currency |

### `agents`

One row per team member.

| Column | Type | Description |
|---|---|---|
| `member` | string | Member name |
| `messages_sent` | number | Messages sent |
| `conversations` | number | Conversations |
| `avg_response_min` | number | Average first response, in minutes (human replies within 24 hours) |
| `deals_won` | number | Deals won |
| `revenue` | number | Revenue won |
| `csat_pct` | number | Share of 4–5 star survey answers, % |
| `currency` | string | Report currency |

## Get a dataset

```
GET /api/v1/reports/{dataset}
```

| Parameter | Type | Description |
|---|---|---|
| `preset` / `from` / `to` | string | Period (see above) |
| `format` | string | `csv` for CSV. Default: JSON |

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

(`schema` and `columns` are shortened here; they list every column.)

| Field | Description |
|---|---|
| `range` | The period actually used |
| `currency` | Report currency |
| `timezone` | Account time zone |
| `schema` | The columns in Looker Studio's field format (`dataType` `STRING` / `NUMBER` / `BOOLEAN`, `semantics`) |
| `columns` | The columns with their types |
| `rows` | One object per row, keyed by column name |

With `format=csv`, the response is `text/csv; charset=utf-8`: a header row with the column names, then one line per row (UTF-8, comma separated, CRLF line endings, empty cell for an empty value). Text that starts with `=`, `+`, `-` or `@` is prefixed with `'` so spreadsheets do not run it as a formula.

```csv
date,revenue,deals_won,deals_created,currency
2026-12-01,4200,3,7,SAR
2026-12-02,0,0,2,SAR
```

## OData v4

The same datasets as an OData v4 service, for tools that read OData feeds (Power BI, Excel).

| Path | Returns |
|---|---|
| `/api/v1/reports/odata` | Service document: the list of entity sets |
| `/api/v1/reports/odata/$metadata` | CSDL (XML) with one entity type per dataset |
| `/api/v1/reports/odata/{dataset}` | The rows of one dataset |

Each entity set has the dataset's name (`deals`, `revenue_daily`, …), the dataset's columns and a numeric key `row` (1, 2, 3 … in order). Types: `number` → `Edm.Double`, `date` → `Edm.Date`, `datetime` → `Edm.DateTimeOffset`, `string` → `Edm.String`. Responses carry the header `OData-Version: 4.0`.

| Parameter | Type | Description |
|---|---|---|
| `from` / `to` / `preset` | string | Period (see above) |
| `$top` | integer | Rows per page, `1`–`5000`. Default `5000` |
| `$skip` | integer | Rows to skip. Default `0` |

When more rows remain, the response has an `@odata.nextLink` to the next page. Other query options (`$filter`, `$select`, `$orderby`, …) are ignored: filter in your BI tool.

```json
{
  "@odata.context": "https://waabek.com/api/v1/reports/odata/$metadata#revenue_daily",
  "value": [
    { "row": 1, "date": "2026-12-01", "revenue": 4200, "deals_won": 3, "deals_created": 7, "currency": "SAR" }
  ],
  "@odata.nextLink": "https://waabek.com/api/v1/reports/odata/revenue_daily?$top=1&$skip=1&from=2026-12-01&to=2026-12-10"
}
```

> **Note:** `@odata.nextLink` keeps `from` and `to` but not `preset`. When you page through OData results, set the period with `from` and `to`.

## Errors

| Status | `code` | When |
|---|---|---|
| `401` | — | `Invalid API key` |
| `403` | `plan_no_api` | Your plan does not include API access |
| `403` | `permission_denied` | The key lacks `crm:read` (`required: "crm:read"`) |
| `403` | `member_forbidden` | The team member's role has no access to reports |
| `403` | `plan_feature` | Your plan does not include BI feeds (`feature: "allow_bi_connectors"`) |
| `404` | `not_found` | Unknown dataset or entity set |
| `405` | — | Method other than `GET` / `HEAD` |
| `429` | `rate_limited` | Over 60 requests per minute for this key (see `Retry-After`) |
| `503` | `not_migrated` | Reports are not set up on the server yet; try again later |

On OData paths, `404` is `{ "error": { "code": "not_found", "message": "Unknown entity set" } }`. See also [Errors](/docs/api/errors) and [Rate limits](/docs/api/rate-limits).

## Examples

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

## Connect Looker Studio

Looker Studio reads outside data through **Community Connectors** written in Google Apps Script. WABEK does not publish a connector: the code below is a **template you deploy yourself** in your own Google account.

1. Open [script.google.com](https://script.google.com), create a project and paste the code.
2. In the project settings, show the `appsscript.json` manifest and add a `dataStudio` section (name, company, description), as described in Google's Community Connector guide.
3. **Deploy → New deployment → Add-on / Looker Studio connector**, then open the deployment link in Looker Studio.
4. Enter a WABEK API key with the `crm:read` permission and choose a dataset.

The JSON response already includes `schema` in Looker Studio's format, so `getSchema` can pass it on. Looker Studio expects dates as `YYYYMMDD` and date-times as `YYYYMMDDHHMMSS`, so `getData` converts them.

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

The date range of the report is sent as `from` / `to`; date-times are in UTC.

> **Warning:** Google Sheets `IMPORTDATA` **cannot** read these feeds: it cannot send the `X-API-Key` header. Do not put the key in the URL instead; anyone who can open the sheet would see it. In Google Sheets, use an Apps Script function with `UrlFetchApp`, as in the template above.

## Connect Power BI

### Web source (JSON or CSV)

1. **Get Data → Web → Advanced**.
2. **URL parts:** `https://waabek.com/api/v1/reports/deals?preset=12m&format=csv` (or without `format=csv` for JSON, then expand `rows`).
3. **HTTP request header parameters:** `X-API-Key` with your key.
4. When asked for credentials, choose **Anonymous** (the key is in the header).

The same in the Advanced Editor (Power Query M):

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

### OData feed

The **OData feed** dialog cannot add a custom header, so open the feed from the Advanced Editor with the `Headers` option:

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

Power BI follows `@odata.nextLink` to load every page. Without dates the entity sets cover the last 30 days; for another period, point `OData.Feed` at an entity set URL with `from` and `to`, for example `https://waabek.com/api/v1/reports/odata/deals?from=2026-01-01&to=2026-12-31`.

### Excel

**Data → Get Data → From Other Sources → From Web → Advanced**, with the same URL and the `X-API-Key` header. The Power Query code above also works in Excel.

> **Warning:** The key is saved inside the Power BI or Excel file. Use a separate named key with only the `crm:read` permission, and revoke it if the file is shared outside your team.
