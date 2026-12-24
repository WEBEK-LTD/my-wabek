---
title: "CRM: companies"
description: "/api/v1/crm/companies — create, find (by domain), update and delete companies, and put contacts in a company with a role."
section: api
order: 15
slug: api/crm-companies
---

# CRM: companies

Companies group the people you sell to in a business: each contact can belong to one company, with a role (for example *Purchasing manager*), and deals can be linked to a company. The dashboard shows a company page with its people, deals, orders and tickets.

- Authentication: your API key in `X-API-Key` (or `Authorization: Bearer <key>`).
- Key permissions: `crm:read` for `GET`, `crm:write` for `POST` / `PATCH` / `DELETE`.
- Plan: companies are included from the **Starter** plan (500 companies; Pro 10,000; Business unlimited). Without it the endpoints answer `403` with `code: "plan_feature"`.
- Rate limit: 100 requests per minute per key (shared with the rest of `/api/v1`).

## One company per domain

The domain is the company's identity: `https://www.acme.com/about`, `acme.com` and `info@acme.com` all become `acme.com`. Free e-mail providers (gmail.com, outlook.com …) are refused as company domains. Creating a second company with the same domain answers `409` with `code: "duplicate_domain"` and the existing company — or updates it when you send `"upsert": true`.

## List and find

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

`size` is one of `1-10`, `11-50`, `51-200`, `201-500`, `501-1000`, `1000+`.

## Create (or update by domain)

```
POST /api/v1/crm/companies
{ "name": "Acme Trading", "website": "acme.com", "industry": "Retail", "size": "51-200", "upsert": true }
```

`201 { "company": … }` when created, `200 { "company": …, "updated": true }` when an existing domain was updated.

## Read, update, delete

```
GET    /api/v1/crm/companies/{id}
PATCH  /api/v1/crm/companies/{id}
DELETE /api/v1/crm/companies/{id}
```

`GET` adds the company's people and its roll-ups:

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

`open_totals`, `won_totals` and `orders_totals` have one amount per currency. Use them when you work in more than one currency: `open_deals_value`, `won_value` and `orders_value` add all amounts up as they are.

Deleting a company keeps its contacts and deals; they are only unlinked.

## People of a company

```
POST   /api/v1/crm/companies/{id}/contacts   { "contact_ids": ["b6d8…"], "role": "Purchasing manager" }
DELETE /api/v1/crm/companies/{id}/contacts?contact_id=b6d8…
```

A contact belongs to one company: adding it to another company moves it.

## Errors

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid_name`, `invalid_domain`, `invalid_size`, `invalid_website` | A field is not valid |
| 403 | `plan_feature` / `plan_limit` | Not in the plan / company limit reached (with `upsert`, an existing company is still updated) |
| 404 | `not_found` | No such company in this account |
| 409 | `duplicate_domain` | Another company has this domain (`existing.id`) |
