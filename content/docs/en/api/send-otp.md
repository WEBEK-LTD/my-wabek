---
title: "Send a verification code"
description: "POST /api/v1/otp — generate a 6-digit verification code and send it to a WhatsApp number."
seo_description: "Send a 6-digit verification code over WhatsApp with POST /api/v1/otp. Request body, code lifetime, sending number, errors, examples and best practices."
section: api
order: 7
slug: api/send-otp
---

# Send a verification code

```
POST /api/v1/otp
```

WABEK generates a random **6-digit** code, stores it hashed, and sends it to the recipient over WhatsApp. You get an `otpId` to use later in [Verify a code](/docs/api/verify-otp).

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` |

## Request body

| Field | Type | Required | Description |
|---|---|---|---|
| `phone` | string | Yes | Recipient number in international format (digits only). `to` is accepted as an alias. |
| `purpose` | string | No | `verification` (default), `login` or `transaction` |
| `instance_id` | string | No | ID of one of your connected numbers to send from (see `GET /api/v1/instances`) |
| `brand_name` | string | No | Name shown above the code in WhatsApp Web messages, e.g. your store name. Letters, digits, spaces and `& ' -` only, at most 40 characters (anything else is removed) |

## Code properties

| Property | Value |
|---|---|
| Length | 6 digits |
| Validity | 10 minutes by default (may vary with platform settings) |
| Use | Single use |
| Attempts | At most 5 wrong attempts, then the code is invalidated |
| Storage | Keyed hash (HMAC-SHA256); the code itself is never stored |
| Sending limits | 1 code per number per minute and 5 per number per hour (`429` + `Retry-After`) |

## Sending number

The code is always sent from **your own** connected numbers:

- the number given in `instance_id`, if it is yours and connected;
- otherwise your **default** number;
- otherwise a connected WhatsApp Web number, else your first connected number.
- On Cloud API numbers the code is sent through an approved **Authentication** template. See [The verification-code template](/docs/getting-started/messaging-window).

> **Note:** The text of the code message is fixed and cannot be customized from this endpoint. If you want your own branded text, generate the code yourself and send it with [Send a message](/docs/api/send-message) using the `code` field.

## Response

`200 OK`

```json
{
  "success": true,
  "otpId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "messageId": "wamid.HBgMOTY2NTAwMDAwMDAwFQIAERgSQzE2..."
}
```

| Field | Description |
|---|---|
| `otpId` | ID of the code, for [Verify a code](/docs/api/verify-otp) |
| `messageId` | WhatsApp's message ID (may be `null` on WhatsApp Web numbers). Use it with [message status](/docs/api/numbers-status-opt-out) |
| `warning` | Only present when it applies: `recipient_unreachable` means that the last message to this number in the past 24 hours could not be delivered. The code is sent all the same |

> **Note:** The response field is named `otpId`; the verify endpoint accepts it as `otp_id` or `otpId`.

## Errors

| Status | Response | Cause |
|---|---|---|
| `400` | `{"error": "phone required"}` | Missing number |
| `400` | `{"success": false, "error": "Invalid phone number", "code": "invalid_phone"}` | The number has fewer than 7 or more than 15 digits |
| `401` | `{"error": "Invalid API key"}` | Invalid key |
| `403` | `{"success": false, "error": "Recipient has opted out", "code": "opted_out"}` | The recipient opted out or is blocked in your account (also `plan_no_api` / `permission_denied`) |
| `409` | `{"success": false, "error": "Failed to send verification code", "code": "no_instance"}` | You have no connected WhatsApp number. An `instance_id` that is not one of your connected numbers is ignored and your default number is used |
| `429` | `{"error": "Too many requests", ...}` + `Retry-After` | Request limit exceeded (per number, or per key per hour) |
| `500` | `{"success": false, "error": "Failed to send verification code", "code": "internal"}` | The code could not be created |
| `502` | `{"success": false, "error": "Failed to send verification code", "code": "template_failed"}` | WhatsApp refused the message. `code` is `template_failed` (no approved Authentication template worked), `outside_window` (no template configured and the recipient is outside the 24-hour window) or `send_failed` |
| `502` | `{"success": false, "error": "This WhatsApp number has no approved authentication template. …", "code": "template_failed", "reason": "otp_template_missing", "templates": ["wabek_otp", "digits", …]}` | The Cloud API number has no template under any of the names tried. Create one and wait for Meta's approval; `status` and `code` are the same as for other template errors |

When sending fails the code is invalidated, so it can never be verified.

## When the code does not arrive

`200` means that WhatsApp took the message. WhatsApp can report afterwards that it could not be delivered, most often because the number has no WhatsApp (error `131026`). To hear about it, subscribe to the `message_status` [outgoing webhook](/docs/api/outgoing-webhooks): for a code the event carries `otp_id`. When `status` is `failed`, offer the person another way, such as SMS or email. The failure is also listed in **Message logs**.

## Examples

```bash
curl -X POST https://waabek.com/api/v1/otp \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "phone": "966500000000", "purpose": "login" }'
```

```javascript
const res = await fetch("https://waabek.com/api/v1/otp", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.WABEK_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ phone: "966500000000", purpose: "login" }),
});
if (!res.ok) throw new Error(`OTP send failed: ${res.status}`);
const { otpId } = await res.json();
// Store otpId in the user's server-side session, not in the browser.
```

```php
<?php
$ch = curl_init('https://waabek.com/api/v1/otp');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'X-API-Key: ' . getenv('WABEK_API_KEY'),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS     => json_encode([
        'phone'   => '966500000000',
        'purpose' => 'login',
    ]),
]);
$body   = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($status === 200) {
    $_SESSION['otp_id'] = json_decode($body, true)['otpId'];
}
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/v1/otp",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={"phone": "966500000000", "purpose": "login"},
    timeout=30,
)
resp.raise_for_status()
otp_id = resp.json()["otpId"]
```

## Best practices

- Keep `otpId` in the user's session on your server; do not send it to the browser unless you need to.
- On your server, limit code requests per number and per user (for example one request per minute) to prevent abuse and protect your quota.
