---
title: "جلب عقد"
description: "GET /api/v1/contracts/{id} — حالة العقد وسجل التدقيق وملف PDF الموقّع."
seo_description: "اقرأ العقد عبر GET /api/v1/contracts/{id}: حالته، وسجل التدقيق الكامل، ورابط تنزيل ملف PDF الموقّع بعد التوقيع، وهو صالح لمدة 5 دقائق."
section: api
order: 41
slug: api/contracts-get
---

# جلب عقد

```
GET /api/v1/contracts/{id}
```

يعيد حالة العقد وسجل التدقيق. بعد التوقيع، تتضمن الاستجابة رابط تنزيل ملف PDF الموقّع صالحًا لمدة 5 دقائق.

يتطلب باقة تتضمن التوقيع الإلكتروني (Business) ومفتاح API بصلاحية `contacts:read`.

## الترويسات

| الترويسة | القيمة |
|---|---|
| `X-API-Key` | مفتاحك (أو `Authorization: Bearer <key>`) |

## الاستجابة

`200 OK`

```json
{
  "contract": {
    "id": "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b",
    "title": "Annual maintenance agreement",
    "status": "signed",
    "signer_name": "Omar Haddad",
    "signer_phone": "966501234567",
    "sent_at": "2026-12-10T10:00:00.000Z",
    "viewed_at": "2026-12-10T11:00:00.000Z",
    "signed_at": "2026-12-10T11:03:00.000Z",
    "signature_method": "draw",
    "body_hash": "3b7e0c4a91d2f8e65c0a7b39d1e4f2a8c6b05d9e7f13a2c48b6d0e9f1a3c5b72",
    "signed_pdf_hash": "9f2c1a7be4d05a6c3e8b71f0d2a49c5e6b13f87a0c4d92e51b6a7f3c8d0e2b41",
    "has_pdf": true
  },
  "events": [
    { "type": "created", "ip": null, "created_at": "2026-12-10T10:00:00.000Z" },
    { "type": "sent", "ip": null, "created_at": "2026-12-10T10:00:01.000Z" },
    { "type": "viewed", "ip": "203.0.113.7", "created_at": "2026-12-10T11:00:00.000Z" },
    { "type": "otp_verified", "ip": "203.0.113.7", "created_at": "2026-12-10T11:02:00.000Z" },
    { "type": "signed", "ip": "203.0.113.7", "created_at": "2026-12-10T11:03:00.000Z" }
  ],
  "signed_pdf_url": "https://…/crm-files/…/contract.pdf?token=…"
}
```

قيمة `status` إحدى: `draft` و`sent` و`viewed` و`signed` و`declined` و`expired` و`void`. الحقل `body_hash` هو بصمة SHA-256 لنص العقد الذي رآه العميل، و`signed_pdf_hash` بصمة SHA-256 لملف PDF الموقّع.

## الأخطاء

| الحالة | `code` | السبب |
|---|---|---|
| `401` | — | مفتاح API غير صالح |
| `403` | `plan_feature` | باقتك لا تتضمن التوقيع الإلكتروني. وأيضًا `plan_no_api` / `permission_denied` |
| `404` | — | لا يوجد عقد بهذا المعرّف في حسابك |
| `429` | `rate_limited` | تجاوز حد الطلبات |

## أمثلة

```bash
curl https://waabek.com/api/v1/contracts/6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b \
  -H "X-API-Key: $WABEK_API_KEY"
```

```javascript
const res = await fetch("https://waabek.com/api/v1/contracts/6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b", {
  headers: { "X-API-Key": process.env.WABEK_API_KEY },
});
const { contract, signed_pdf_url } = await res.json();
console.log(contract.status, signed_pdf_url);
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/contracts/6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => ['X-API-Key: ' . getenv('WABEK_API_KEY')],
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);

echo $data['contract']['status'] ?? $data['error'];
```

```python
import os
import requests

resp = requests.get(
    "https://waabek.com/api/v1/contracts/6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    timeout=30,
)
print(resp.json()["contract"]["status"])
```
