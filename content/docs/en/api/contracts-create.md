---
title: "Send a contract for e-signature"
description: "POST /api/v1/contracts — create a contract from a template and send the signing link on WhatsApp."
seo_description: "Create a contract from a template with POST /api/v1/contracts, fill in its variables and send the customer a WhatsApp link to sign it with a one-time code."
section: api
order: 40
slug: api/contracts-create
---

# Send a contract for e-signature

```
POST /api/v1/contracts
```

Creates a contract from one of your templates (Dashboard → CRM → Contracts → Templates), fills its `{{variables}}` and sends the signing link to the customer's WhatsApp from your number. The customer opens the link on their phone, confirms a one-time code sent to the same WhatsApp number, then draws or types their signature. You get a signed PDF with an audit trail (timestamps, IP addresses, device, document SHA-256), stored on the contact.

Requires a plan with e-signature (Business) and an API key with the `send` permission.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` |

## Request body

| Field | Type | Required | Description |
|---|---|---|---|
| `template_id` | string | Yes | Template id (shown in the template editor URL and returned by the dashboard API) |
| `phone` | string | Yes* | Signer's WhatsApp number with the country code (`966501234567`; a number that starts with a single 0 is refused). *Or `contact_id`. A new contact is created when the number is not in your contacts. |
| `contact_id` | string | No | An existing contact instead of `phone` |
| `signer_name` | string | No | Signer's name (defaults to the contact's name) |
| `title` | string | No | Contract title (defaults to the template name) |
| `variables` | object | No | Values for the template's `{{variables}}`, e.g. `{"amount": "1,200 SAR"}`. `contact_name`, `contact_phone`, `contact_email`, `company_name` and `date` are filled automatically. |
| `language` | string | No | `en`, `ar`, `fr` or `tr` (defaults to the template's language) — the signing page and messages use it |
| `expires_days` | number | No | Link validity in days, 1–90 (default 14) |
| `send` | boolean | No | `false` creates a draft without sending (default `true`) |

## Response

`201 Created`

```json
{
  "contract": {
    "id": "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b",
    "title": "Annual maintenance agreement",
    "status": "sent",
    "language": "en",
    "signer_name": "Omar Haddad",
    "signer_phone": "966501234567",
    "sent_at": "2026-12-10T10:00:00.000Z",
    "expires_at": "2026-12-24T10:00:00.000Z",
    "body_hash": "3b7e0c4a91d2f8e65c0a7b39d1e4f2a8c6b05d9e7f13a2c48b6d0e9f1a3c5b72",
    "has_pdf": false
  },
  "signing_url": "https://waabek.com/sign/Qm9vZ2xlLWlzLWEtdG9rZW4tZXhhbXBsZQ",
  "delivered": true,
  "delivery_error": null
}
```

| Field | Type | Description |
|---|---|---|
| `contract` | object | The contract (see [Get a contract](/docs/api/contracts-get)) |
| `signing_url` | string | The signing link. Only returned here — a new send replaces it. |
| `delivered` | boolean | Whether WhatsApp accepted the message. `false` with a Cloud API number when the customer has not written to you in the last 24 hours: share `signing_url` another way. |
| `delivery_error` | string \| null | Why it was not delivered (`outside_window`, `no_instance`, `opted_out`…) |

## Errors

| Status | `code` | Cause |
|---|---|---|
| `400` | `template_required` / `phone_required` | Missing field, or a phone number without its country code |
| `400` | `missing_variables` (with `missing: [...]`) | A template variable has no value |
| `401` | — | Invalid API key |
| `403` | `plan_feature` | Your plan does not include e-signature. Also `plan_no_api` / `permission_denied` |
| `404` | `template_not_found` / `contact_not_found` | Unknown id |
| `429` | `rate_limited` | Request limit exceeded |

## Examples

```bash
curl -X POST https://waabek.com/api/v1/contracts \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "template_id": "2a4c6e80-1b3d-4f50-9a7c-0e2d4f6a8b1c",
    "phone": "966501234567",
    "signer_name": "Omar Haddad",
    "variables": { "amount": "1,200 SAR", "address": "Villa 12" }
  }'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/contracts", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.WABEK_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    template_id: "2a4c6e80-1b3d-4f50-9a7c-0e2d4f6a8b1c",
    phone: "966501234567",
    signer_name: "Omar Haddad",
    variables: { amount: "1,200 SAR", address: "Villa 12" },
  }),
});
const data = await res.json();
console.log(res.ok ? data.signing_url : data.error);
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/contracts');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'X-API-Key: ' . getenv('WABEK_API_KEY'),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS     => json_encode([
        'template_id' => '2a4c6e80-1b3d-4f50-9a7c-0e2d4f6a8b1c',
        'phone'       => '966501234567',
        'signer_name' => 'Omar Haddad',
        'variables'   => ['amount' => '1,200 SAR', 'address' => 'Villa 12'],
    ]),
]);
$data = json_decode(curl_exec($ch), true);
curl_close($ch);

echo $data['signing_url'] ?? $data['error'];
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/v1/contracts",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={
        "template_id": "2a4c6e80-1b3d-4f50-9a7c-0e2d4f6a8b1c",
        "phone": "966501234567",
        "signer_name": "Omar Haddad",
        "variables": {"amount": "1,200 SAR", "address": "Villa 12"},
    },
    timeout=30,
)
data = resp.json()
print(data.get("signing_url") or data.get("error"))
```
