---
title: "Get a contract"
description: "GET /api/v1/contracts/{id} — status, audit trail and signed PDF of a contract."
seo_description: "Read a contract with GET /api/v1/contracts/{id}: its status, the full audit trail and, once signed, a download link of the signed PDF valid for 5 minutes."
section: api
order: 41
slug: api/contracts-get
---

# Get a contract

```
GET /api/v1/contracts/{id}
```

Returns a contract's status and audit trail. Once it is signed, the response includes a download link of the signed PDF, valid for 5 minutes.

Requires a plan with e-signature (Business) and an API key with the `contacts:read` permission.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |

## Response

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

`status` is one of `draft`, `sent`, `viewed`, `signed`, `declined`, `expired`, `void`. `body_hash` is the SHA-256 of the contract text the customer saw; `signed_pdf_hash` is the SHA-256 of the signed PDF file.

## Errors

| Status | `code` | Cause |
|---|---|---|
| `401` | — | Invalid API key |
| `403` | `plan_feature` | Your plan does not include e-signature. Also `plan_no_api` / `permission_denied` |
| `404` | — | No contract with this id in your account |
| `429` | `rate_limited` | Request limit exceeded |

## Examples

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
