---
title: "مصدر العميل (الإسناد)"
description: "GET /api/v1/attribution — إعلان «انقر لمراسلة واتساب» أو المنشور أو رابط واتساب المتتبَّع الذي جاء منه العميل."
section: api
order: 15
slug: api/attribution
---

# مصدر العميل (الإسناد)

```
GET /api/v1/attribution?phone=201001234567
```

يعيد المصدر الذي جاء منه العميل: إعلان «انقر لمراسلة واتساب» أو المنشور الذي جاءت منه رسالته الأولى (أرقام WhatsApp Cloud API)، أو رابط واتساب المتتبَّع الذي فتحه (`/w/CODE`)، مع كل نقاط التواصل اللاحقة. استخدمه لإرسال المصدر إلى نظام CRM أو أداة الإعلانات لديك.

يتطلب باقة تتيح الوصول إلى API؛ وتحتاج المفاتيح ذات الصلاحيات المقيّدة إلى `contacts:read`.

## معاملات الاستعلام

| الحقل | النوع | مطلوب | الوصف |
|---|---|---|---|
| `phone` | string | نعم | بالصيغة الدولية |

## الاستجابة `200`

```json
{
  "contact": { "id": "8d0c…", "name": "Ahmed Ali", "phone": "201001234567" },
  "first_touch": {
    "type": "ctwa_ad",
    "ad_id": "120210000000000",
    "source_url": "https://fb.me/2abcDEF",
    "headline": "Winter sale",
    "ctwa_clid": "ARAkL…",
    "link": null,
    "channel": "ad",
    "source_label": "Winter sale",
    "at": "2026-12-09T14:30:00.000Z"
  },
  "touches": []
}
```

قيمة `type` هي `ctwa_ad` أو `ctwa_post` أو `wa_link`. في حالة الرابط المتتبَّع يحتوي `link` على `{ "id", "name", "code" }` وتكون `channel` إحدى القيم `ad` أو `post` أو `branch` أو `salesperson` أو `print` أو `other`.

## الأخطاء

| الحالة | السبب |
|---|---|
| `400` | `phone` مفقود أو ليس بالصيغة الدولية |
| `404` | لا توجد جهة اتصال بهذا الرقم |

## أمثلة

```bash
curl "https://waabek.com/api/v1/attribution?phone=201001234567" -H "X-API-Key: YOUR_API_KEY"
```

```javascript
const res = await fetch('https://waabek.com/api/v1/attribution?phone=201001234567', { headers: { 'X-API-Key': 'YOUR_API_KEY' } })
const { first_touch } = await res.json()
```

```php
$ch = curl_init('https://waabek.com/api/v1/attribution?phone=201001234567');
curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['X-API-Key: YOUR_API_KEY']]);
$data = json_decode(curl_exec($ch), true);
```

```python
import requests

r = requests.get("https://waabek.com/api/v1/attribution", params={"phone": "201001234567"}, headers={"X-API-Key": "YOUR_API_KEY"})
print(r.json()["first_touch"])
```
