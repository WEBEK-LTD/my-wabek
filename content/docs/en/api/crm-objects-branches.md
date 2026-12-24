---
title: "CRM: custom objects and branches"
description: "/api/v1/crm/objects and /api/v1/crm/branches — define your own record types (Property, Car, Course…), add records, and tag contacts, deals, orders and appointments with a branch."
seo_description: "Define your own CRM record types with typed fields, add records over the API, and tag contacts, deals, orders and appointments with a branch."
section: api
order: 16
slug: api/crm-objects-branches
---

# CRM: custom objects and branches

- Authentication: your API key in `X-API-Key` (or `Authorization: Bearer <key>`).
- Key permissions: `crm:read` for `GET`, `crm:write` for `POST` / `PATCH` / `DELETE`.
- Plans: custom objects are in **Business** (20 object types); branches are in **Pro** (5 branches) and **Business** (unlimited). Otherwise `403` with `code: "plan_feature"`.

## Custom objects

An object type has a key (`property`), names, typed fields and the links its records may have. Field types are the same as the contact custom fields: `text`, `number`, `date` (YYYY-MM-DD), `select` (one of `options`), `currency` (with a 3-letter `currency`) and `file` (an `https://` link). Values are returned as strings, normalised (`"1250000.00"` for money).

### Define an object (idempotent)

```
POST /api/v1/crm/objects
{
  "key": "property", "label": "Property", "label_plural": "Properties", "icon": "home",
  "fields": [
    { "key": "address", "label": "Address", "type": "text", "required": true },
    { "key": "price", "label": "Price", "type": "currency", "currency": "SAR" },
    { "key": "kind", "label": "Kind", "type": "select", "options": ["Villa", "Flat"] }
  ],
  "primary_field": "address",
  "relations": { "contact": true, "company": false, "deal": true }
}
```

`201 { "object": …, "created": true }`. Sending the same key again adds only the fields that are missing and answers `200 { "created": false }` — fields the account edited are kept. `GET /api/v1/crm/objects` lists the objects with their `records_count`.

`icon` is one of `cube`, `home`, `car`, `academic`, `calendar`, `key`, `briefcase`, `truck`, `wrench`, `heart`, `shopping`, `document`, `map`, `tag`.

### Records

```
GET    /api/v1/crm/objects/{key}/records?search=&contact_id=&company_id=&deal_id=&page=1&limit=50
POST   /api/v1/crm/objects/{key}/records
GET    /api/v1/crm/objects/{key}/records/{id}
PATCH  /api/v1/crm/objects/{key}/records/{id}
DELETE /api/v1/crm/objects/{key}/records/{id}
```

```json
POST /api/v1/crm/objects/property/records
{ "values": { "address": "Olaya St 12", "price": "1250000", "kind": "Villa" }, "contact_id": "b6d8…", "external_id": "MLS-4411" }
```

With `external_id` a second `POST` updates the same record instead of adding one. Invalid values answer `400` with `code: "invalid_values"` and `errors: [{ "field": "price", "error": "not_a_number" }]` (`required`, `not_a_number`, `not_a_date`, `not_an_option`, `not_a_url`, `unknown_field`). A link the object does not allow, or to a row of another account, answers `400 invalid_link`.

## Branches

```
GET  /api/v1/crm/branches
POST /api/v1/crm/branches/assign
{ "entity": "contacts", "ids": ["b6d8…", "c7e9…"], "branch_id": "9a1b…" }
```

`entity` is one of `contacts`, `deals`, `orders` (commerce orders), `cod_orders` (COD / store orders) and `appointments`. `branch_id: null` removes the branch. → `{ "changed": 2 }`.

Each branch has `name`, `code`, `region`, `address`, `hours` (`{ "mon": [{ "open": "09:00", "close": "17:00" }], … }` in the branch `timezone`), `phone` and `instance_id` (the WhatsApp number it answers on). Contacts and orders that come in on a branch's number are tagged with that branch automatically.

The dashboard list endpoints accept `branch=<id>` (or `branch=none`); team members assigned to branches only see their branches' rows.
