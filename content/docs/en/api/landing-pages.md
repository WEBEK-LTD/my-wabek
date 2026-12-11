---
title: "Landing pages"
description: "GET /api/v1/landing-pages — your landing and link-in-bio pages with their public URL, views, clicks and leads."
section: api
order: 16
slug: api/landing-pages
---

# Landing pages

```
GET /api/v1/landing-pages
```

Lists your landing pages and link-in-bio pages with their public address and counters. Building pages: [Landing pages and link-in-bio](/docs/guides/landing-pages).

> **Note:** Available from the **Starter** plan. Other plans get `403` `plan_feature`.

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |

Key permission: `crm:read`.

`200 OK`

```json
{
  "pages": [
    {
      "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "kind": "landing",
      "slug": "olive-thyme",
      "title": "Olive & Thyme",
      "status": "published",
      "published": true,
      "language": "en",
      "url": "https://waabek.com/p/olive-thyme",
      "views": 1284,
      "clicks": 312,
      "leads": 47,
      "published_at": "2026-12-10T09:00:00.000Z",
      "updated_at": "2026-12-11T08:12:00.000Z"
    }
  ]
}
```

`kind` is `landing` (`/p/<slug>`) or `bio` (`/bio/<slug>`); `status` is `draft`, `published` or `unpublished`. Views are counted once per visitor per 30 minutes; bots and link previews are not counted.

Leads from page forms are contacts with the source `form`; read them with [List contacts](/docs/api/list-contacts) or start a journey from them with the **Submits a form** start step.
