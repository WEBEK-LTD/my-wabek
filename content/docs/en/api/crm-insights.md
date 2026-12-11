---
title: "CRM: customer insights"
description: "/api/v1/crm/insights — churn risk with its reasons, RFM segment and lifetime value per customer, and next month's revenue forecast with its range."
section: api
order: 17
slug: api/crm-insights
---

# CRM: customer insights

Customer insights are computed every night (and when someone presses **Refresh** in **CRM → Customer insights**) from your orders — commerce orders, COD and store orders — chats, support tickets and satisfaction surveys. Every number is explained: there is no black box.

- Authentication: your API key in `X-API-Key` (or `Authorization: Bearer <key>`); permission `crm:read`.
- Plan: **Pro** or **Business** (`allow_churn_forecast` for churn and the forecast, `allow_rfm` for segments and value).

## Customers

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

### RFM segments

Recency, frequency and money spent are scored 1–5 against your other customers, then mapped to: `champions`, `loyal`, `potential_loyalists`, `new_customers`, `promising`, `need_attention`, `about_to_sleep`, `at_risk`, `cant_lose`, `hibernating`, `lost`. The segment is also stored on the contact, so a saved segment (and a campaign audience) can use the condition *RFM segment is …* or *Churn risk is at least …*.

### Lifetime value

`clv_historical` is what the customer spent so far. `clv_predicted` is the expected spend over the next 12 months = average order × orders per year (from the customer's own rhythm) × (1 − churn risk / 100).

### Churn risk drivers

Risk = 10 + the points of each driver, from 0 to 100 (high ≥ 60, medium ≥ 35).

| `key` | Points | `value` |
|---|---|---|
| `overdue` / `very_overdue` | +20 / +40 | days since the last order (later than 1.5× / 3× the usual gap) |
| `single_old_order` | +15 | days since the only order (older than 90 days) |
| `fewer_orders` | +15 | orders in the last 90 days (less than half of the 90 days before) |
| `replies_dropped` | +10 | messages in the last 30 days (less than half the usual rate) |
| `gone_quiet` | +10 | days without a message (more than 60) |
| `open_tickets` | +8 each, max +16 | unresolved tickets |
| `sla_breached` | +6 | tickets past their deadline |
| `low_satisfaction` / `happy_customer` | +15 / −10 | last CSAT (1–5) or NPS (0–10) score |
| `recent_order` | −10 | days since the last order (within the usual gap) |
| `active_chat` | −5 | wrote in the last 7 days |

## Revenue forecast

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

- `run_rate`: average of the last 3 full months of non-subscription orders.
- `pipeline`: open deals (in the account's base currency) expected to close by the end of the month, each counted at its win probability; deals without a close date are listed in `undated_deals` and not counted.
- `recurring`: active commerce subscriptions due in the month × their current price.
- `low` / `high`: an 80 % range from the spread of the past months and the pipeline's uncertainty.

`404 not_computed` until insights have been computed once.
