---
title: "صفحات الهبوط"
description: "GET /api/v1/landing-pages — صفحات الهبوط ورابط البايو مع رابطها العام وعدد الزيارات والنقرات والعملاء المحتملين."
section: api
order: 16
slug: api/landing-pages
---

# صفحات الهبوط

```
GET /api/v1/landing-pages
```

يعرض صفحات الهبوط وصفحات رابط البايو مع عناوينها العامة وعدّاداتها. إنشاء الصفحات: [صفحات الهبوط ورابط البايو](/docs/guides/landing-pages).

> **ملاحظة:** متاح من باقة **المبتدئة**. تحصل الباقات الأخرى على `403` `plan_feature`.

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |

صلاحية المفتاح: `crm:read`.

`200 OK`

```json
{
  "pages": [
    {
      "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "kind": "landing",
      "slug": "olive-thyme",
      "title": "زيتون وزعتر",
      "status": "published",
      "published": true,
      "language": "ar",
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

`kind` هي `landing` (‏`/p/<slug>`) أو `bio` (‏`/bio/<slug>`)، و`status` هي `draft` أو `published` أو `unpublished`. تُحتسب الزيارة مرة لكل زائر كل 30 دقيقة، ولا تُحتسب الروبوتات ومعاينات الروابط.

العملاء المحتملون من نماذج الصفحات هم جهات اتصال مصدرها `form`؛ اقرأهم عبر [عرض جهات الاتصال](/docs/api/list-contacts) أو ابدأ لهم رحلة بخطوة البداية **يرسل نموذجًا**.
